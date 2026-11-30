// All AI for Sayable lives here, in the offscreen document. This is the only file that imports Firebase.
//
// Routing:
//  - Private pages (and public pages with the cloud switch off) call ONLY nameOnDevice(): a manual
//    `'LanguageModel' in self` + availability() gate, then an ONLY_ON_DEVICE model, or nothing.
//    This works around firebase-js-sdk issue #10635, where ONLY_ON_DEVICE can silently use the cloud.
//  - Public pages with the cloud allowed call nameHybrid(): PREFER_ON_DEVICE for steps 3-4, then
//    ONLY_IN_CLOUD with a stronger prompt for the controls still unnamed (step 5).

import { initializeApp, type FirebaseApp, type FirebaseOptions } from "firebase/app";
import { CustomProvider, initializeAppCheck } from "firebase/app-check";
import {
  getAI,
  getGenerativeModel,
  GoogleAIBackend,
  InferenceMode,
  InferenceSource,
  type GenerativeModel,
  type Part,
} from "firebase/ai";
import { fetchAndActivate, getRemoteConfig, getValue } from "firebase/remote-config";
import { firebaseConfig } from "#firebase-config";
import {
  LABEL_SCHEMA,
  RC_DEFAULTS,
  type Confidence,
  type DeviceStatus,
  type LabelRequest,
  type LabelResponse,
  type LabelResult,
  type RemoteConfigValues,
} from "../shared/contracts";
import { crossCheck } from "../shared/agree";
import { buildPrompt, meetsFloor, parseLabels, SYSTEM_PROMPT } from "../shared/labels";
import { hostIsSensitive } from "../rules/privacy";
import { lookupShared, publishShared, sharedDocId, type SharedNameStore, type VoteField } from "../shared/shared-names";

/** Thrown when a private-page request comes back from anywhere but the device. Never swallowed silently. */
export class PrivacyBreach extends Error {
  constructor(source: unknown) {
    super(`Private-page request returned inferenceSource=${String(source)}; result discarded.`);
    this.name = "PrivacyBreach";
  }
}

const LM_OPTS = {
  expectedInputs: [{ type: "text" as const, languages: ["en"] }, { type: "image" as const }],
  expectedOutputs: [{ type: "text" as const, languages: ["en"] }],
};

/** Model calls give up after this long so one slow prompt cannot stall the page. */
export const MODEL_TIMEOUT_MS = 20_000;
/**
 * Until Nano has answered once, its prompts get this long instead. The first prompt after Chrome starts also
 * loads the model into memory: in the live eval on 2026-11-29 that first text prompt ran past 20 s and was
 * dropped (the second prompt took 6 s), so its controls had one answer and stayed unnamed. 60 s covers the
 * slowest load seen (about 26 s) with room for a busy machine.
 */
export const COLD_MODEL_TIMEOUT_MS = 60_000;
let deviceWarm = false;
let warming: Promise<void> | null = null;

let config: FirebaseOptions | null = firebaseConfig;
let rcValues: RemoteConfigValues = { ...RC_DEFAULTS };
let rcLoaded = false;
let deviceApp: FirebaseApp | null = null;
let cloudApp: FirebaseApp | null = null;
let installAppCheck: (app: FirebaseApp) => void = installDebugAppCheck;
let makeSharedStore: ((cloud: FirebaseApp) => SharedNameStore) | null = null;
let sharedStore: SharedNameStore | null = null;

/** Test hook: lets tests pretend a Firebase project is set up, with the SDK mocked. */
export function setFirebaseConfigForTests(c: FirebaseOptions | null): void {
  config = c;
  deviceApp = null;
  cloudApp = null;
  sharedStore = null;
  makeSharedStore = null;
  installAppCheck = installDebugAppCheck;
  rcValues = { ...RC_DEFAULTS };
  rcLoaded = false;
  deviceWarm = false;
  warming = null;
}

export const isCloudConfigured = (): boolean => config !== null;
export const remoteConfigValues = (): RemoteConfigValues => rcValues;

// ---------------------------------------------------------------- on-device gate

/**
 * How long availability() may take. In Chrome 158 with no on-device model and the component updater off
 * (a new profile, or a managed Chrome that blocks component updates), availability() never settles, which
 * stalled the whole ladder: no Nano and no cloud fallback either. A real answer comes back in well under
 * a second, so 3 s only ever cuts off the hang.
 */
export const AVAILABILITY_TIMEOUT_MS = 3_000;

/** availability(), or "unknown" when it throws or does not answer in time. */
async function availabilityWithin(): Promise<DeviceStatus> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      LanguageModel.availability(LM_OPTS),
      new Promise<DeviceStatus>((resolve) => (timer = setTimeout(() => resolve("unknown"), AVAILABILITY_TIMEOUT_MS))),
    ]);
  } catch (err) {
    console.info("[Sayable] Nano availability() threw", err);
    return "unknown";
  } finally {
    clearTimeout(timer);
  }
}

export async function deviceStatus(): Promise<DeviceStatus> {
  if (!("LanguageModel" in self)) return "unavailable";
  return availabilityWithin();
}

/**
 * Loads Nano into memory before the first page needs it, so the first real prompt is not also the slow one.
 * Called when the offscreen document starts. On-device only: it creates a session and closes it, no prompt,
 * no network. Safe to call again; a failure is logged and the next call tries again.
 */
export function warmDevice(): Promise<void> {
  warming ??= (async () => {
    if (!("LanguageModel" in self) || (await availabilityWithin()) !== "available") {
      warming = null;
      return;
    }
    const t0 = Date.now();
    const session = await LanguageModel.create(LM_OPTS);
    session?.destroy();
    console.info(`[Sayable] Nano loaded in ${Date.now() - t0} ms`);
  })().catch((err: unknown) => {
    console.info("[Sayable] Nano warm-up failed", err);
    warming = null;
  });
  return warming;
}

/** The #10635 gate. Private pages only reach a model when this is true. */
export async function deviceReady(): Promise<boolean> {
  if (!("LanguageModel" in self)) return false;
  return (await availabilityWithin()) === "available";
}

// ---------------------------------------------------------------- Firebase setup

/**
 * Two Firebase apps on purpose. The device app has no App Check and no Remote Config, so a private
 * page never triggers a token exchange or any other request. The cloud app carries App Check.
 */
function getDeviceApp(): FirebaseApp {
  deviceApp ??= initializeApp(config!, "sayable-device");
  return deviceApp;
}

export function getCloudApp(): FirebaseApp {
  if (cloudApp) return cloudApp;
  cloudApp = initializeApp(config!, "sayable-cloud");
  installAppCheck(cloudApp);
  return cloudApp;
}

/**
 * The extension's App Check: the debug provider, or none in a release build. The hosted Try it page swaps
 * in reCAPTCHA Enterprise with setAppCheckInstaller (src/tryit/tryit.ts).
 */
export function installDebugAppCheck(app: FirebaseApp): void {
  const debugToken = typeof __APPCHECK_DEBUG_TOKEN__ === "string" ? __APPCHECK_DEBUG_TOKEN__ : "";
  if (debugToken) {
    // Dev builds only (`npm run build:dev`): the release build inlines "" here and refuses to run with a token.
    // Must be set before initializeAppCheck. reCAPTCHA cannot load in MV3; see docs/design.md for the plan.
    (self as unknown as { FIREBASE_APPCHECK_DEBUG_TOKEN: string }).FIREBASE_APPCHECK_DEBUG_TOKEN = debugToken;
    initializeAppCheck(app, {
      provider: new CustomProvider({ getToken: () => Promise.reject(new Error("debug provider only")) }),
      isTokenAutoRefreshEnabled: true,
    });
  }
}

/** Replaces how the cloud app gets App Check. Call before the first model call. */
export function setAppCheckInstaller(install: (app: FirebaseApp) => void): void {
  installAppCheck = install;
}

/**
 * Turns on the shared name cache (src/shared/shared-names.ts) with a Firestore store built on the cloud
 * app, made the first time a public page needs it. Without this call the ladder never touches Firestore.
 */
export function useSharedStore(make: (cloud: FirebaseApp) => SharedNameStore): void {
  makeSharedStore = make;
  sharedStore = null;
}

/** Test hook: a store with no Firestore behind it. */
export function setSharedStoreForTests(store: SharedNameStore | null): void {
  sharedStore = store;
  makeSharedStore = null;
}

function getSharedStore(): SharedNameStore | null {
  if (sharedStore || !makeSharedStore || !config) return sharedStore;
  try {
    sharedStore = makeSharedStore(getCloudApp());
  } catch (err) {
    console.info("[Sayable] shared names off", err);
    makeSharedStore = null;
  }
  return sharedStore;
}

/** Longest DNS name, and a cap so a bad config cannot make every host check slow. */
const MAX_HOST_LENGTH = 253;
const MAX_EXTRA_HOSTS = 500;

/**
 * Parses the Remote Config `extra_private_hosts` value: a JSON array of host globs such as "*.bank.example".
 * Anything that is not a host-shaped string is dropped; a value that is not an array gives an empty list.
 */
export function parseHostList(raw: string): string[] {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];
  return data
    .filter((h): h is string => typeof h === "string")
    .map((h) => h.trim().toLowerCase())
    .filter((h) => h.length > 0 && h.length <= MAX_HOST_LENGTH && /^[a-z0-9*.-]+$/.test(h))
    .slice(0, MAX_EXTRA_HOSTS);
}

/** Remote Config for the public path only. Falls back to in-code defaults on any failure. */
async function loadRemoteConfig(): Promise<void> {
  if (rcLoaded || !config) return;
  rcLoaded = true;
  try {
    const rc = getRemoteConfig(getCloudApp());
    rc.settings.minimumFetchIntervalMillis = 60 * 60 * 1000;
    rc.defaultConfig = {
      ...RC_DEFAULTS,
      extra_private_hosts: JSON.stringify(RC_DEFAULTS.extra_private_hosts),
    };
    await fetchAndActivate(rc);
    const floor = getValue(rc, "min_inject_confidence").asString() as Confidence;
    rcValues = {
      cloud_enabled: getValue(rc, "cloud_enabled").asBoolean(),
      cloud_model: getValue(rc, "cloud_model").asString() || RC_DEFAULTS.cloud_model,
      max_ladder_step: getValue(rc, "max_ladder_step").asNumber() || RC_DEFAULTS.max_ladder_step,
      batch_size: getValue(rc, "batch_size").asNumber() || RC_DEFAULTS.batch_size,
      min_inject_confidence: ["high", "medium"].includes(floor) ? floor : RC_DEFAULTS.min_inject_confidence,
      extra_private_hosts: parseHostList(getValue(rc, "extra_private_hosts").asString()),
      shared_cache_enabled: getValue(rc, "shared_cache_enabled").asBoolean(),
      prompt_version: getValue(rc, "prompt_version").asString() || RC_DEFAULTS.prompt_version,
    };
  } catch (err) {
    console.warn("[Sayable] Remote Config unavailable, using defaults", err);
  }
}

/** Loads Remote Config (once) and returns the values. Only for a page already known to be public. */
export async function loadRemoteConfigValues(): Promise<RemoteConfigValues> {
  await loadRemoteConfig();
  return rcValues;
}

const onDeviceParams = {
  createOptions: {
    ...LM_OPTS,
    initialPrompts: [{ role: "system" as const, content: [{ type: "text" as const, value: SYSTEM_PROMPT }] }],
  },
  promptOptions: { responseConstraint: LABEL_SCHEMA },
};

const inCloudParams = () => ({
  model: rcValues.cloud_model,
  systemInstruction: SYSTEM_PROMPT,
  generationConfig: { responseMimeType: "application/json", responseJsonSchema: LABEL_SCHEMA },
});

/** Private pages, behind deviceReady() only. */
function deviceModel(): GenerativeModel {
  return getGenerativeModel(getAI(getDeviceApp(), { backend: new GoogleAIBackend() }), {
    mode: InferenceMode.ONLY_ON_DEVICE,
    onDeviceParams,
  });
}

/** Public pages, steps 3-4: Nano when it is ready, Gemini in the cloud otherwise. */
export function hybridModel(): GenerativeModel {
  return getGenerativeModel(getAI(getCloudApp(), { backend: new GoogleAIBackend() }), {
    mode: InferenceMode.PREFER_ON_DEVICE,
    onDeviceParams,
    inCloudParams: inCloudParams(),
  });
}

/** Public pages, step 5: the hard cases, cloud only. */
function cloudModel(): GenerativeModel {
  return getGenerativeModel(getAI(getCloudApp(), { backend: new GoogleAIBackend() }), {
    mode: InferenceMode.ONLY_IN_CLOUD,
    inCloudParams: inCloudParams(),
  });
}

// ---------------------------------------------------------------- helpers

function withTimeout<T>(p: Promise<T>, ms = MODEL_TIMEOUT_MS): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("model timed out")), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(t);
        reject(e instanceof Error ? e : new Error(String(e)));
      },
    );
  });
}

/** One on-device call: the long first-load budget until Nano has answered once (see COLD_MODEL_TIMEOUT_MS). */
async function onDevice<T>(p: Promise<T>): Promise<T> {
  const v = await withTimeout(p, deviceWarm ? MODEL_TIMEOUT_MS : COLD_MODEL_TIMEOUT_MS);
  deviceWarm = true;
  return v;
}

/** Text plus PNG crops (PNG only: issue #10690 sends other image types to the cloud). */
function promptParts(req: LabelRequest, forCloud = false): Array<string | Part> {
  const parts: Array<string | Part> = [buildPrompt(req, forCloud)];
  for (const c of req.controls) {
    if (c.pngBase64) parts.push(`Image for ${c.id}:`, { type: "inlineData", inlineData: { mimeType: "image/png", data: c.pngBase64 } });
  }
  return parts;
}

function base64ToBlob(b64: string): Blob {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: "image/png" });
}

/** The raw Prompt API, for builds with no Firebase project. Strictly local. */
async function rawDevicePrompt(req: LabelRequest): Promise<LabelResult[]> {
  const session = await LanguageModel.create({ ...LM_OPTS, initialPrompts: [{ role: "system", content: SYSTEM_PROMPT }] });
  try {
    const content: Array<{ type: "text" | "image"; value: string | Blob }> = [{ type: "text", value: buildPrompt(req) }];
    for (const c of req.controls) {
      if (c.pngBase64) content.push({ type: "text", value: `Image for ${c.id}:` }, { type: "image", value: base64ToBlob(c.pngBase64) });
    }
    const text = await onDevice(session.prompt([{ role: "user", content }], { responseConstraint: LABEL_SCHEMA }));
    return parseLabels(text, req, "device");
  } finally {
    session.destroy();
  }
}

function stripImages(req: LabelRequest): LabelRequest {
  if (rcValues.max_ladder_step >= 4) return req;
  return { ...req, controls: req.controls.map(({ pngBase64: _png, ...c }) => c) };
}

// ---------------------------------------------------------------- the ladder, steps 3-5

/** One on-device answer through Firebase AI Logic, with the private-page tripwire. */
async function deviceGenerate(req: LabelRequest): Promise<LabelResult[]> {
  const result = await onDevice(deviceModel().generateContent(promptParts(req)));
  if (result.response.inferenceSource !== InferenceSource.ON_DEVICE) {
    console.error("[Sayable] privacy tripwire", result.response.inferenceSource);
    throw new PrivacyBreach(result.response.inferenceSource);
  }
  return parseLabels(result.response.text(), req, "device");
}

const textOnly = (req: LabelRequest): LabelRequest => ({ ...req, controls: req.controls.map(({ pngBase64: _png, ...c }) => c) });

/** A failed answer (a timeout, say) counts as no answer, so the cross-check caps those names at low. */
async function answerOrNone(ask: () => Promise<LabelResult[]>, step: string): Promise<LabelResult[]> {
  try {
    return await ask();
  } catch (err) {
    if (err instanceof PrivacyBreach) throw err;
    console.info(`[Sayable] Nano ${step} answer failed`, err);
    return [];
  }
}

/**
 * Steps 3 and 4 as two answers, text only and then with the image crops, cross-checked (src/shared/agree.ts).
 * A Nano name is applied only when both answers back it; when Remote Config stops the ladder at step 3, or a
 * control has no crop, there is only one answer and the name stays at low.
 */
async function deviceAnswers(
  req: LabelRequest,
  ask: (q: LabelRequest) => Promise<LabelResult[]>,
  imageAnswer?: (q: LabelRequest) => Promise<LabelResult[]>,
): Promise<LabelResult[]> {
  let t0 = Date.now();
  const text = await answerOrNone(() => ask(textOnly(req)), "text");
  console.info(`[Sayable] Nano text answer: ${Date.now() - t0} ms, ${text.filter((l) => l.label).length}/${req.controls.length} named`);
  const withCrops = rcValues.max_ladder_step >= 4 ? req.controls.filter((c) => c.pngBase64) : [];
  t0 = Date.now();
  const image = withCrops.length ? await answerOrNone(() => (imageAnswer ?? ask)({ ...req, controls: withCrops }), "image") : [];
  if (withCrops.length) console.info(`[Sayable] Nano image answer: ${Date.now() - t0} ms, ${image.filter((l) => l.label).length}/${withCrops.length} named`);
  return crossCheck(image, text, req.controls, req.pageTitle);
}

/** Steps 3-4 on the device only. Returns an empty result, never the cloud, when Nano is not ready. */
export async function nameOnDevice(req: LabelRequest): Promise<LabelResponse> {
  if (!(await deviceReady())) return { labels: [], skipped: "device-not-ready" };
  return { labels: await deviceAnswers(req, config ? deviceGenerate : rawDevicePrompt) };
}

/**
 * The service worker classified the page before Remote Config was fetched here, so a host added only in
 * Remote Config is checked again now that the list is loaded.
 */
const remotelyPrivate = (req: LabelRequest): boolean => hostIsSensitive(req.host, rcValues.extra_private_hosts);

function cloudPermitted(req: LabelRequest): boolean {
  return (
    config !== null &&
    !req.isPrivate &&
    req.cloudAllowed &&
    rcValues.cloud_enabled &&
    rcValues.max_ladder_step >= 5 &&
    !remotelyPrivate(req)
  );
}

/** Public pages with the cloud allowed: steps 3-4 through PREFER_ON_DEVICE, then step 5 in the cloud. */
export async function nameHybrid(req: LabelRequest): Promise<LabelResponse> {
  if (req.isPrivate) throw new PrivacyBreach("nameHybrid called for a private page");
  await loadRemoteConfig();
  if (remotelyPrivate(req)) return nameOnDevice({ ...req, isPrivate: true, cloudAllowed: false });
  if (!cloudPermitted(req)) return nameOnDevice(req);
  const stripped = stripImages(req);
  const floor = rcValues.min_inject_confidence;

  // Before Nano or the cloud: names other people's calls already gave these controls on this site.
  const store = getSharedStore();
  const shared = await lookupShared(stripped, rcValues.shared_cache_enabled, store);
  if (shared.rest.length === 0) return { labels: shared.hits };
  const r = { ...stripped, controls: shared.rest };
  const done = (named: LabelResult[], cloudLog?: LabelResponse["cloudLog"]): LabelResponse => {
    publishShared(r, rcValues.shared_cache_enabled, store, shared, named.filter((l) => meetsFloor(l, floor)));
    return cloudLog ? { labels: [...shared.hits, ...named], cloudLog } : { labels: [...shared.hits, ...named] };
  };
  let labels: LabelResult[] = [];

  if (await deviceReady()) {
    // Steps 3-4, cross-checked like on a private page. The image answer goes through PREFER_ON_DEVICE; in the
    // rare case it was answered in the cloud anyway, it is dropped and those controls go to step 5 below.
    labels = await deviceAnswers(r, deviceGenerate, async (q) => {
      const result = await onDevice(hybridModel().generateContent(promptParts(q)));
      if (result.response.inferenceSource === InferenceSource.ON_DEVICE) return parseLabels(result.response.text(), q, "device");
      console.info("[Sayable] the hybrid image answer came from the cloud; using step 5 instead");
      return [];
    });
  }

  const hard = r.controls.filter((c) => !labels.some((l) => l.id === c.id && meetsFloor(l, floor)));
  if (hard.length === 0) return done(labels);

  const hardReq = { ...r, controls: hard };
  const result = await withTimeout(cloudModel().generateContent(promptParts(hardReq, true)));
  const text = result.response.text();
  const cloudLabels = parseLabels(text, hardReq, "cloud");
  const merged = [...labels.filter((l) => !cloudLabels.some((c) => c.id === l.id && c.label)), ...cloudLabels.filter((c) => c.label)];
  return done(merged, { request: buildPrompt(hardReq, true), response: text, inferenceSource: String(result.response.inferenceSource) });
}

/**
 * One "right" or "wrong" vote in the shared cache, for a public frame the service worker vouched for.
 * Resolves false when sharing is off, the host is private by Remote Config, or the write fails.
 */
export async function voteShared(origin: string, sig: string, field: VoteField): Promise<boolean> {
  if (!config) return false;
  await loadRemoteConfig();
  let host: string;
  try {
    host = new URL(origin).hostname;
  } catch {
    return false;
  }
  if (!rcValues.cloud_enabled || !rcValues.shared_cache_enabled || hostIsSensitive(host, rcValues.extra_private_hosts)) return false;
  const store = getSharedStore();
  if (!store) return false;
  try {
    await store.vote(await sharedDocId(origin, sig), field);
    return true;
  } catch (err) {
    console.info("[Sayable] shared vote not recorded", err);
    return false;
  }
}

/** Entry point for one batch. The private check happens here first, before anything else runs. */
export async function labelBatch(req: LabelRequest): Promise<LabelResponse> {
  if (req.isPrivate || !req.cloudAllowed || !config) return nameOnDevice(req);
  return nameHybrid(req);
}
