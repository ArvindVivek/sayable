// Live check of the shared name cache against the real sayable-hybrid Firestore, with the deployed rules:
// signs in anonymously, writes a name under a random test id, reads it back, votes once, and checks that the
// rules refuse what they must (a second vote, HTML, an overwrite, listing). Needs src/offscreen/firebase-config.ts.
//   node scripts/shared-live-check.mjs
// The test docs it leaves behind sit under random ids no page can produce (sha256 of a random string), and
// rules forbid deletes, so they are never served.
// App Check is enforced on Firestore, so the script exchanges the debug token from .env.local
// (SAYABLE_APPCHECK_DEBUG_TOKEN) for an App Check token, as the extension's offscreen document does.
//   SAYABLE_NO_APPCHECK=1 node scripts/shared-live-check.mjs   (expect the first check to fail)
import { initializeApp } from "firebase/app";
import { CustomProvider, initializeAppCheck } from "firebase/app-check";
import { getAuth, signInAnonymously } from "firebase/auth";
import { collection, doc, getDoc, getDocs, getFirestore, increment, serverTimestamp, setDoc, writeBatch } from "firebase/firestore/lite";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = readFileSync(join(root, "src/offscreen/firebase-config.ts"), "utf8");
const field = (k) => src.match(new RegExp(`${k}:\\s*"([^"]+)"`))?.[1];
const config = Object.fromEntries(["apiKey", "authDomain", "projectId", "appId"].map((k) => [k, field(k)]));

const app = initializeApp(config);
const debugToken = readFileSync(join(root, ".env.local"), "utf8")
  .match(/^SAYABLE_APPCHECK_DEBUG_TOKEN=(.*)$/m)?.[1]
  ?.trim()
  .replace(/^"|"$/g, "");
if (!debugToken) throw new Error("SAYABLE_APPCHECK_DEBUG_TOKEN missing from .env.local");
const projectNumber = config.appId.split(":")[1];
// SAYABLE_NO_APPCHECK=1 skips the token, to prove enforcement: the create should then be refused.
if (!process.env.SAYABLE_NO_APPCHECK) initializeAppCheck(app, {
  isTokenAutoRefreshEnabled: false,
  provider: new CustomProvider({
    async getToken() {
      const r = await fetch(
        `https://firebaseappcheck.googleapis.com/v1/projects/${projectNumber}/apps/${config.appId}:exchangeDebugToken?key=${config.apiKey}`,
        { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ debugToken }) },
      );
      const j = await r.json();
      if (!j.token) throw new Error(`App Check exchange failed (${r.status})`);
      return { token: j.token, expireTimeMillis: Date.now() + 30 * 60 * 1000 };
    },
  }),
});
const { user } = await signInAnonymously(getAuth(app));
const db = getFirestore(app);
const id = createHash("sha256").update(`live-check|${randomUUID()}`).digest("hex");
const ref = doc(db, "names", id);
const results = [];
const check = async (what, fn, shouldPass) => {
  let ok;
  try {
    await fn();
    ok = shouldPass;
  } catch (err) {
    ok = !shouldPass && /permission/i.test(String(err));
    if (shouldPass || !ok) console.log(`  ${what}: ${err}`);
  }
  results.push(ok);
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
};
const vote = (f) => {
  const b = writeBatch(db);
  b.update(ref, { [f]: increment(1) });
  b.set(doc(db, "names", id, "votes", `${user.uid}_${f}`), { uid: user.uid, field: f, createdAt: serverTimestamp() });
  return b.commit();
};

console.log(`signed in anonymously as ${user.uid.slice(0, 6)}…, test doc ${id.slice(0, 12)}…`);
await check("create a well-formed name", () => setDoc(ref, { name: "Add to bag", step: "cloud", right: 0, wrong: 0, createdAt: serverTimestamp() }), true);
await check("read it back", async () => {
  const d = (await getDoc(ref)).data();
  if (d?.name !== "Add to bag" || d.right !== 0 || d.wrong !== 0 || "uid" in d) throw new Error(`unexpected ${JSON.stringify(d)}`);
}, true);
await check("vote right once", () => vote("right"), true);
await check("counter reads 1 after the vote", async () => {
  if ((await getDoc(ref)).data()?.right !== 1) throw new Error("right is not 1");
}, true);
await check("refuse a second right vote", () => vote("right"), false);
await check("refuse overwriting the name", () => setDoc(ref, { name: "Buy now", step: "cloud", right: 0, wrong: 0, createdAt: serverTimestamp() }), false);
const id2 = createHash("sha256").update(`live-check|${randomUUID()}`).digest("hex");
await check("refuse an HTML name", () => setDoc(doc(db, "names", id2), { name: "<b>x</b>", step: "cloud", right: 0, wrong: 0, createdAt: serverTimestamp() }), false);
await check("refuse listing the collection", () => getDocs(collection(db, "names")), false);

const passed = results.filter(Boolean).length;
console.log(`${passed}/${results.length} live checks passed`);
process.exit(passed === results.length ? 0 : 1);
