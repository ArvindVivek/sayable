// Firestore rules for the shared name cache, run against the local emulator: `npm run test:rules`.
// Each user is a separate app whose requests carry a mock auth token, so no Auth emulator is needed.

import { deleteApp, initializeApp, type FirebaseApp } from "firebase/app";
import {
  collection,
  connectFirestoreEmulator,
  getDocs,
  query,
  where,
  doc,
  getDoc,
  getFirestore,
  increment,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  deleteDoc,
  writeBatch,
  type Firestore,
} from "firebase/firestore";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const PROJECT = "demo-sayable-rules";
const HOST = "127.0.0.1";
const PORT = 8085;
const apps: FirebaseApp[] = [];
/** Writes fail with "permission denied"; the emulator reports a denied get as "false for 'get' @ L…". */
const DENIED = /permission|false for/i;

function dbAs(uid: string | null): Firestore {
  const app = initializeApp({ projectId: PROJECT, apiKey: "fake" }, `u-${uid ?? "anon"}-${apps.length}`);
  apps.push(app);
  const db = getFirestore(app);
  connectFirestoreEmulator(db, HOST, PORT, uid ? { mockUserToken: { user_id: uid, sub: uid } } : undefined);
  return db;
}

const id = (n: number) => n.toString(16).padStart(64, "0");
/** A well-formed new name. No writer uid: the doc is readable by anyone signed in. */
const good = (name = "Add to bag") => ({
  name,
  step: "cloud",
  right: 0,
  wrong: 0,
  createdAt: serverTimestamp(),
});

/** One vote: the +1 and the user's vote doc in one batch, as src/offscreen/shared-store.ts writes it. */
function vote(db: Firestore, docId: string, uid: string, field: "right" | "wrong", by = 1, voteUid = uid) {
  const b = writeBatch(db);
  b.update(doc(db, "names", docId), { [field]: increment(by) });
  b.set(doc(db, "names", docId, "votes", `${voteUid}_${field}`), { uid: voteUid, field, createdAt: serverTimestamp() });
  return b.commit();
}

let alice: Firestore;
let bob: Firestore;
let nobody: Firestore;

beforeAll(async () => {
  await fetch(`http://${HOST}:${PORT}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: "DELETE" });
  alice = dbAs("alice");
  bob = dbAs("bob");
  nobody = dbAs(null);
});

afterAll(async () => {
  await Promise.all(apps.map((a) => deleteApp(a)));
});

describe("names: create", () => {
  it("lets a signed-in user create a well-formed name", async () => {
    await expect(setDoc(doc(alice, "names", id(1)), good())).resolves.toBeUndefined();
    await expect(getDoc(doc(bob, "names", id(1)))).resolves.toBeTruthy();
  });

  it("refuses anyone not signed in, to read or write", async () => {
    await expect(setDoc(doc(nobody, "names", id(2)), good())).rejects.toThrow(DENIED);
    await expect(getDoc(doc(nobody, "names", id(1)))).rejects.toThrow(DENIED);
  });

  it("refuses a doc id that is not a sha256 hex string", async () => {
    await expect(setDoc(doc(alice, "names", "not-a-hash"), good())).rejects.toThrow(DENIED);
    await expect(getDoc(doc(alice, "names", "not-a-hash"))).rejects.toThrow(DENIED);
  });

  it.each([
    ["an empty name", { name: "" }],
    ["a 61-char name", { name: "a".repeat(61) }],
    ["HTML", { name: "<img src=x onerror=alert(1)>" }],
    ["a stray angle bracket", { name: "Next >" }],
    ["a newline", { name: "Add\nto bag" }],
    ["edge spaces", { name: " Add to bag" }],
    ["a non-string name", { name: 42 }],
    ["an unknown step", { step: "rule" }],
    ["right not 0", { right: 5 }],
    ["wrong not 0", { wrong: 1 }],
    ["a float counter", { right: 0.5 }],
    ["a writer uid, even the caller's own", { uid: "alice" }],
    ["a client-chosen time", { createdAt: Timestamp.fromMillis(0) }],
    ["an extra field", { note: "hi" }],
  ])("refuses %s", async (_what, patch) => {
    await expect(setDoc(doc(alice, "names", id(3)), { ...good(), ...patch })).rejects.toThrow(DENIED);
  });

  it("refuses a missing field", async () => {
    const noStep: Partial<ReturnType<typeof good>> = good();
    delete noStep.step;
    await expect(setDoc(doc(alice, "names", id(4)), noStep)).rejects.toThrow(DENIED);
  });

  it("is create-only: a second write over an existing name is refused", async () => {
    await expect(setDoc(doc(bob, "names", id(1)), good("Remove from bag"))).rejects.toThrow(DENIED);
    await expect(setDoc(doc(alice, "names", id(1)), good("Remove from bag"))).rejects.toThrow(DENIED);
  });

  it("never allows a delete, even by the writer", async () => {
    await expect(deleteDoc(doc(alice, "names", id(1)))).rejects.toThrow(DENIED);
  });
});

describe("names: votes", () => {
  it("lets any signed-in user add one right and one wrong", async () => {
    await expect(vote(bob, id(1), "bob", "right")).resolves.toBeUndefined();
    await expect(vote(bob, id(1), "bob", "wrong")).resolves.toBeUndefined();
    const snap = await getDoc(doc(alice, "names", id(1)));
    expect(snap.data()).toMatchObject({ right: 1, wrong: 1, name: "Add to bag" });
  });

  it("refuses a second vote on the same counter by the same user", async () => {
    await expect(vote(bob, id(1), "bob", "wrong")).rejects.toThrow(DENIED);
  });

  it("refuses a counter change without the vote doc", async () => {
    await expect(updateDoc(doc(alice, "names", id(1)), { wrong: increment(1) })).rejects.toThrow(DENIED);
  });

  it("refuses +2, -1, and a vote doc in someone else's name", async () => {
    await expect(vote(alice, id(1), "alice", "right", 2)).rejects.toThrow(DENIED);
    await expect(vote(alice, id(1), "alice", "wrong", -1)).rejects.toThrow(DENIED);
    await expect(vote(alice, id(1), "alice", "wrong", 1, "carol")).rejects.toThrow(DENIED);
  });

  it("refuses a vote doc without the +1", async () => {
    const v = doc(alice, "names", id(1), "votes", "alice_right");
    await expect(setDoc(v, { uid: "alice", field: "right", createdAt: serverTimestamp() })).rejects.toThrow(DENIED);
  });

  it("refuses changing the name or any other field while voting", async () => {
    const b = writeBatch(alice);
    b.update(doc(alice, "names", id(1)), { right: increment(1), name: "Buy now" });
    b.set(doc(alice, "names", id(1), "votes", "alice_right"), { uid: "alice", field: "right", createdAt: serverTimestamp() });
    await expect(b.commit()).rejects.toThrow(DENIED);
    await expect(updateDoc(doc(alice, "names", id(1)), { step: "nano" })).rejects.toThrow(DENIED);
  });

  it("refuses listing the collection, even signed in", async () => {
    await expect(getDocs(collection(alice, "names"))).rejects.toThrow(DENIED);
    await expect(getDocs(query(collection(alice, "names"), where("uid", "==", "alice")))).rejects.toThrow(DENIED);
  });

  it("keeps vote docs unreadable", async () => {
    await expect(getDoc(doc(bob, "names", id(1), "votes", "bob_right"))).rejects.toThrow(DENIED);
  });
});
