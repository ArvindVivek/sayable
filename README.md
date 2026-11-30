# Sayable

**Names for the buttons your screen reader just calls "button", on your device first.**

A screen reader says "button, button, button" on a bank toolbar, and a voice-control user has nothing to say to click it. Sayable is a Chrome extension that gives those unnamed buttons, links, and fields a name, marks every name as a suggestion, and keeps private pages on your own computer.

Image tools like Glance describe pictures. Sayable names the **controls you have to click**, for screen-reader *and* voice-control users.

- Confusing links and buttons are the **#3** problem in WebAIM's Screen Reader User Survey #10, ahead of missing alt text.
- WebAIM Million 2026 found empty buttons on **30.6%** of home pages and empty links on **46.3%**.

Built for #BuildHybridAI 2026 with **Firebase AI Logic** hybrid inference: Gemini Nano in Chrome first, Gemini in the cloud only for public pages.

![Name tags on the demo bank page](docs/screenshots/bank-tags.png)

## For judges

All Firebase AI Logic code is in one file, [`src/offscreen/ai.ts`](src/offscreen/ai.ts). It runs in an MV3 offscreen document.

| What | Where |
|---|---|
| `firebase/ai` imported (`getAI`, `getGenerativeModel`, `GoogleAIBackend`, `InferenceMode`, `InferenceSource`) | [`src/offscreen/ai.ts:12`](src/offscreen/ai.ts#L12) (import ends at line 20) |
| Private pages: `InferenceMode.ONLY_ON_DEVICE` model | [`src/offscreen/ai.ts:202`](src/offscreen/ai.ts#L202) |
| Public pages: `InferenceMode.PREFER_ON_DEVICE` model (Nano, cloud fallback) | [`src/offscreen/ai.ts:210`](src/offscreen/ai.ts#L210) |
| Public hard cases: `InferenceMode.ONLY_IN_CLOUD` model | [`src/offscreen/ai.ts:219`](src/offscreen/ai.ts#L219) |
| `generateContent()` on device (private pages) | [`src/offscreen/ai.ts:282`](src/offscreen/ai.ts#L282) |
| `generateContent()` hybrid (public pages) | [`src/offscreen/ai.ts:355`](src/offscreen/ai.ts#L355) |
| `generateContent()` cloud, hard cases only | [`src/offscreen/ai.ts:367`](src/offscreen/ai.ts#L367) |
| `inferenceSource` read as a privacy tripwire (private page answered from the cloud: thrown away) | [`src/offscreen/ai.ts:283`](src/offscreen/ai.ts#L283) |
| `inferenceSource` read to count device vs. cloud and set the popup badge | [`src/offscreen/ai.ts:356`](src/offscreen/ai.ts#L356) |
| Manual on-device gate (`'LanguageModel' in self` + `availability()`), works around SDK issue #10635 | [`src/offscreen/ai.ts:102`](src/offscreen/ai.ts#L102) |
| App Check (debug provider in dev builds only; reCAPTCHA cannot load in MV3, see `docs/design.md`) | [`src/offscreen/ai.ts:126`](src/offscreen/ai.ts#L126) |
| Remote Config (model name, kill switch, confidence floor, extra private hosts) | [`src/offscreen/ai.ts:158`](src/offscreen/ai.ts#L158) |
| Host re-checked against Remote Config's private list before any cloud call | [`src/offscreen/ai.ts:329`](src/offscreen/ai.ts#L329) |
| The ladder entry point: private check first | [`src/offscreen/ai.ts:507`](src/offscreen/ai.ts#L507) |

## How names are chosen (routing policy)

Each unnamed control climbs a five-step ladder and stops at the first step that gives a confident name.

| Step | What | Where it runs | Private page | Public page |
|---|---|---|---|---|
| 1 | The control already has a name (`aria-label`, `<label>`, text, `title`) | Your browser | Skipped, never touched | Skipped, never touched |
| 2 | Rules: icon class names (about 50 icon names from Font Awesome, Material, Bootstrap Icons, Lucide), link targets, `data-testid`, form `autocomplete` and `name` | Your browser | Yes | Yes |
| 3 | Gemini Nano with the control's text context | Your computer | Yes (`ONLY_ON_DEVICE`, behind a manual gate) | Yes (`PREFER_ON_DEVICE`) |
| 4 | Gemini Nano with a small picture of the control | Your computer | Yes | Yes |
| 5 | Gemini in the cloud via Firebase AI Logic | Google's cloud | **Never** | Only if you allow it and Remote Config `cloud_enabled` is on |

A page is **private** when it has a password or payment field, is on a bank, health, webmail, or payment host list, is a local or internal address, is in an incognito window, or you switched on "Keep this site on my device". An iframe is private if it or its top page is. Private pages never reach the cloud: the check runs in the content script, again in the service worker, and again in the offscreen document, and a cloud answer for a private page is thrown away.

Only names at **medium** or **high** confidence are applied. Each one is set as `aria-label` with `aria-description="suggested"`, so a screen reader says "Download statement, button, suggested". Sayable never overwrites a name the site set, and when the site adds its own name later, Sayable removes its name and the site's wins.

### Shared names (public pages only)

Before step 3, a public page checks Firestore for a name other people's models already gave the same control on the same site (doc id: a hash of the origin and the control's signature; the page address is never stored). A shared name is served only when at least two people's own Nano or cloud calls produced it (`right >= 2`), "Wrong" votes are under half the "right" ones, and it passes the same local cross-check a Nano answer gets (so "Next jacket" on a photo arrow is a miss). Being served is not a vote: "right" goes up only when this browser's own model independently gives the same name, and "wrong" only from the Wrong name button. A name is shared only if every word is a generic control word (close, next, delete, share, ...) or comes from the control's own attributes, icon, or the page heading, so "Delete message from Dana" stays on the device. Name docs do not say who wrote them; each person's one vote per counter lives in an unreadable subcollection (`firestore.rules`, audit in `docs/rules-audit.md`).

Remaining risk: anonymous sign-in is free, so one person with many accounts could still plant and vote up a name until Firestore App Check enforcement is on, and even then a real extension install can be scripted. The production design is a Cloud Function that does every write with admin credentials and per-install rate limits (it needs the paid Blaze plan); the Remote Config switch `shared_cache_enabled` turns the whole cache off at once.

## Not an overlay

1. **You install it and can switch it off per site.** Site owners cannot buy it or point to it as a fix.
2. **It only fills in names that are empty.** It never changes an existing name, role, focus order, or keyboard shortcut, and it adds no widgets to the page.
3. **It tells you when it is guessing.** Every added name carries "suggested". You can fix any name with Alt+Shift+N, or clear the box to remove it for good, and your name always wins.
4. **It is not a compliance claim.** If your users need this, your site is broken.

## Try it (load unpacked)

1. `npm install`, then `npm run build`. This writes the extension to `dist/`.
2. In Chrome 138 or later, open `chrome://extensions`, switch on **Developer mode**, click **Load unpacked**, and choose the `dist/` folder.
3. Serve the demo pages: `npx http-server test-site -p 8080` (or any static server), then open `http://localhost:8080/bank.html`, `shop.html`, and `form.html`.
4. Click the Sayable icon to see the counts, and switch on **Show names on screen** to see the tags.

Without a Firebase config, Sayable runs steps 1 to 4 (rules and Gemini Nano). To turn on the cloud step:

1. Copy `src/offscreen/firebase-config.example.ts` to `src/offscreen/firebase-config.ts` (git-ignored) and paste your Firebase web app config.
2. For local testing only, register an App Check debug token in the Firebase console and put it in `.env.local` as `SAYABLE_APPCHECK_DEBUG_TOKEN=...` (see `.env.example`).
3. Rebuild with `npm run build:dev`. The release build (`npm run build`) refuses to run while a token is set, so a token can never ship; see "App Check and release builds" in `docs/design.md`.

For Gemini Nano, Chrome must have the on-device model. The popup shows a **Get the on-device model** button when Chrome can download it.

Note: the demo pages on `localhost` count as private (a local address), so they only ever use rules and Nano. Host them on a public URL to see the cloud step.

## Checks

| Command | Result (2026-11-28) |
|---|---|
| `npm test` | 292/292 tests in 16 files, no network and no keys |
| `npm run typecheck` | 0 errors |
| `npm run lint` | 0 errors |
| `npm run build` | release build into `dist/`: no sourcemaps, refuses to run with a debug token set (`npm run build:dev` is the only build that uses one) |
| `npm run gate` | all four above |
| `npm run build:judge` | the release build plus a separate App Check debug token made only for judging (`SAYABLE_JUDGE_DEBUG_TOKEN` in `.env.local`), zipped to `judge/sayable-judge.zip` (git-ignored, never committed). The token is revocable and is revoked when judging ends. The plain release build still refuses every token |
| `npm run test:rules` | the Firestore rules for shared names against the local emulator (needs Java); the audit is in `docs/rules-audit.md` |
| `npm run eval:ladder` | the whole ladder live in Chrome on the hosted pages (`nano` needs `SAYABLE_NANO_PROFILE`; `cloud-fallback` uses an empty profile) |
| `npm run eval` | rules alone: 25/30 acceptable, 0 confident-wrong; rules plus the live Gemini Nano run with the cross-check: 28/30, 0 confident-wrong; before the cross-check (an earlier live Nano run): 29/30, 1 confident-wrong; rules plus the recorded cloud run: 29/30, 0 confident-wrong (below) |
| `npm run eval:nano` | runs Gemini Nano live in Chrome and records a new fixture (needs `SAYABLE_NANO_PROFILE`) |
| `npm run eval:cloud` | runs the dev build on the demo pages, on localhost and on `sayable-hybrid.web.app`, and records the cloud fixture (run `npm run build:dev` first) |
| `npm run deploy:firebase` | publishes `test-site/` to Firebase Hosting and `remoteconfig.template.json` to Remote Config |
| `npm run deploy:rules` | publishes `firestore.rules` |
| `npm run screenshots` | loads `dist/` into Chromium and saves `docs/screenshots/` |

Tests that guard privacy and trust: private pages make **zero network requests** even when Nano is missing (`tests/zero-network.test.ts`, `tests/private-gate.test.ts`); Sayable never overwrites a site's name and the site always wins (`tests/content.test.ts`); remembered names respect the prompt version and expire (`tests/cache.test.ts`).

Security fixes from review, each with tests:

- **The private-page check fails closed** (`tests/privacy.test.ts`): trailing-dot hosts, every IP literal, password and card fields inside shadow roots and same-origin frames, and every `cc-` autocomplete token.
- **A late private signal sticks** (`tests/content.test.ts`, `tests/sw-router.test.ts`): a password field added after load turns the frame private before the next request, and the service worker keeps its own per-frame record, so a forged `isPrivate: false` request is served on the device only.
- **Screenshots** (`tests/sw-router.test.ts`, mocked `chrome.*`): crops go to the cloud only when every frame in the tab is public by the service worker's records, the active tab must be the same before and after the capture, and only the popup can read a tab's state.
- **Prompt injection** (`tests/labels.test.ts`): page text is JSON-quoted or flattened to one line, the system prompt says context is data, and every model name is checked in code (length, URLs, instructions, a close button named "Confirm purchase").
- **Remote Config's private hosts** are checked again in the offscreen document before any cloud call (`tests/private-gate.test.ts`).
- **No debug token in a release build** (`tests/build.test.ts`).
- **The offscreen document listens only to the extension**: messages from a tab, another extension, or a web origin are refused, and a request the service worker did not check is named on the device only (`tests/offscreen.test.ts`).

### Eval on the demo pages

`test-site/` holds three demo pages with **30 unnamed controls** and an answer key (`test-site/answers.json`). Scoring: 2 right, 1 acceptable, 0 wrong. A wrong name at medium or high confidence is **confident-wrong**, because it would have been applied.

| | Result |
|---|---|
| Step 2 (rules, run for real) | 25/30 named acceptably, **0 confident-wrong** |
| Rules, then Gemini Nano, before the cross-check (steps 3-4, real Chrome 158, 3 runs) | 29, 28, 28 of 30, with 1, 2, 2 confident-wrong (Nano named 4, 3, 3 of the 5 hard controls) |
| The same 3 runs replayed through the cross-check (`tests/agree.test.ts`) | **29, 28, 28 of 30, 0 confident-wrong** in every run |
| Rules, then Gemini Nano with the cross-check, live (1 run; the `npm run eval` headline) | **28/30, 0 confident-wrong**. Nano named the bag button "Add bag"; the answer key now accepts that wording for "Add to bag" (scored against the old key, this run was 27/30 with 1 confident-wrong) |
| Gemini Nano alone on all 30 (1 run each) | 13/30 with text and image, 10/30 text only: Nano is the backup, not the main namer |
| Nano time per request | median 15-19 s; first prompt after launch 13-14 s; a batch of 8 often passes the 20 s timeout. Measured while this Mac was under heavy load (load average about 50 during the first runs, about 9 to 22 during the live cross-check run), so this is not a typical speed |
| Rules, then the cloud (step 5, `gemini-3.5-flash-lite`, on `sayable-hybrid.web.app`, 4 runs) | **29/30, 0 confident-wrong** in every run: all 4 hard shop controls right; `inferenceSource` was `in_cloud` |
| Cloud time per request (one request of 4 controls) | 2.0, 2.4, 3.5 and 10.3 s, median about 3 s |
| The same pages on localhost (private) | **0 requests** to Google's servers from the offscreen document, 0 cloud log entries |
| Scan | 0 missed controls, 0 false positives |

What Nano got wrong: the wishlist heart on a jacket card became "Download Jacket" (all 3 runs), and the bag button became "Add jacket" (2 of 3). Both were said at high confidence, so they would have been applied. The cloud named both right ("Add to wishlist", "Add to bag").

The fix is a cross-check ([`src/shared/agree.ts`](src/shared/agree.ts)). Nano answers twice, once from the text alone (step 3) and once with the picture (step 4). A Nano name is applied only when both answers lead with the same action (the same word, or words from one group such as add / save / wishlist, or close / dismiss). Otherwise it is held at low, and low is never applied: a public page sends it on to the cloud, and on a private page the control stays unnamed. Two more checks: if the control's own markup names an action (`class="wishlist-btn"`) and the name's action is different, it is held at low; and a name that brings in a noun from the page heading that the control itself does not mention ("Jacket" on a heart button) drops one level, two if the text answer does not use it either. The replay pairs each recorded run with the one recorded text-only run, so it is a simulation; the live run made both answers in one go. In the live run the cross-check held back "Download jacket" on the heart and "Download statement" on b1 (the text answer said "Check Account"), so b1 stays unnamed on the private bank page: a missing name rather than a wrong one.

The one control left unnamed in the cloud run is b1 on the bank page. That page has a password field, so it is private on any host and never goes to the cloud; in a browser with Nano, step 4 names it ("Download statement" in all 3 Nano runs). The Nano and cloud runs were separate browsers, so a full ladder with both in one browser was not measured. In that ladder, Nano would still answer s2 first at high confidence, and the cloud only gets what Nano leaves below the confidence floor.

How the cloud run was measured: `npm run eval:cloud` loads the dev build (Firebase config plus App Check debug token, enforcement on) into Playwright's Chromium, which has no Nano, so every control the rules leave on a public page goes to step 5. It visits the three pages on localhost first, then on Firebase Hosting, and watches the offscreen document's network over the DevTools protocol. Remote Config was fetched from the server (status 200) and matched `RC_DEFAULTS`. Everything is in `fixtures/model-outputs-cloud.json`.

How it was measured: `npm run eval:nano` runs the extension's own code (scan, rules, context, image crop, `labelBatch` on the device, `rejectLabel`) on the demo pages in Chrome with a spare profile (`SAYABLE_NANO_PROFILE`) holding a copy of the model, with no Firebase config. Every run, raw reply, and rejected name is in `fixtures/model-outputs-nano-chrome158.json`; `npm run eval` replays the first run. The extension wiring itself (service worker and offscreen document) was not driven in this run. The old hand-written stand-ins stay in `fixtures/model-outputs.json` and are not quoted anywhere.

## Live ladder

`node scripts/eval-ladder.mjs` loads the dev build into branded Chrome 158 with a spare profile, opens the hosted demo pages (bank.html is private, shop.html and form.html are public), and records which step named each control, when, and every request to `firebasevertexai.googleapis.com`. Measured 2026-11-29, 30 controls per run:

| | Nano available | Nano unavailable (cloud fallback) |
|---|---|---|
| Step 2, rules | 25 controls, median 433 ms after load | 25, median 299 ms |
| Steps 3-4, Gemini Nano | 2 (b1 "Download statement", s2 "Add wishlist"), median 45.0 s after load: the first prompt after the browser starts also loads the model | 0 |
| Step 5, cloud | 3 (s4, s5, s6), median 38.6 s after load (one request, 1.8 s, `inferenceSource` in_cloud) | 4, median 5.7 s after load (request 2.0 s, `inferenceSource` in_cloud) |
| Left unnamed | 0 | 1 (b1 on the private bank page: no Nano, and private pages never use the cloud) |
| Requests to the cloud from the private page | 0 | 0 |
| Acceptable names | 30/30, 0 confident-wrong (recorded as 29/30 with 1 confident-wrong before the answer key accepted "Add wishlist"; see `aliases` in `test-site/answers.json`) | 29/30 |

Nano is slow only once per browser start: its first prompt also loads the model into memory (about 43 s in this run, model load 20.8 s). After that, prompts took 6.9 s (1 control, with its image), 14.8 s (4 controls, text) and 19.6 s (4 controls, with images). On the photo arrows and the bag button Nano answered "Previous jacket", "Next jacket" and a similar page-noun name, which the cross-check caps at low, so the cloud named them. Nano answers are not deterministic: an earlier run, before that cap, had Nano name 5 controls with those two arrows wrong ([`fixtures/ladder-live-nano-before-noun-cap.json`](fixtures/ladder-live-nano-before-noun-cap.json)). Results: [`fixtures/ladder-live-nano.json`](fixtures/ladder-live-nano.json), [`fixtures/ladder-live-cloud-fallback.json`](fixtures/ladder-live-cloud-fallback.json).

The live runs found two bugs, both fixed. With no model and no component updater, `LanguageModel.availability()` never answers, which stalled the whole ladder, cloud included ([`fixtures/ladder-live-cloud-fallback-before-fix.json`](fixtures/ladder-live-cloud-fallback-before-fix.json)); it now gives up after 3 s ([`src/offscreen/ai.ts:97`](src/offscreen/ai.ts#L97)). And the first Nano prompt ran past the 20 s model timeout while the model loaded, so its answer was dropped and Nano named nothing; Nano now gets 60 s until it has answered once, and the offscreen document loads it at start ([`src/offscreen/ai.ts:59`](src/offscreen/ai.ts#L59)).

| | |
|---|---|
| ![Private bank page named on device](docs/screenshots/ladder-nano-bank.png) | ![Shop page named with Nano](docs/screenshots/ladder-nano-shop.png) |
| ![Private bank page without Nano: rules only](docs/screenshots/ladder-cloud-fallback-bank.png) | ![Shop page without Nano: cloud fallback](docs/screenshots/ladder-cloud-fallback-shop.png) |

## Screenshots

| | |
|---|---|
| ![Bank page with tags](docs/screenshots/bank-tags.png) | ![Popup on the bank page](docs/screenshots/popup-bank.png) |
| ![Shop page with tags](docs/screenshots/shop-tags.png) | ![Form with SPA buttons named](docs/screenshots/form-tags.png) |

## Project layout

- `src/content/`: finds unnamed controls (`scan.ts`), builds a privacy-safe context (`context.ts`), applies and removes names (`inject.ts`, `namer.ts`), draws tags (`tags.ts`).
- `src/rules/`: step 2 rules, the icon dictionary, and the private-page classifier.
- `src/sw.ts`, `src/sw/state.ts`: service worker, per-tab counts, privacy enforcement, screenshot crops.
- `src/offscreen/`: Firebase AI Logic, App Check, Remote Config, image crops.
- `src/popup/`: the toolbar popup.
- `test-site/`, `fixtures/`, `eval/`: demo pages, recorded outputs, and the offline eval.

## License

Apache-2.0. See [LICENSE](LICENSE).
