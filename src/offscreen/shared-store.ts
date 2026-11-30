// The Firestore side of the shared name cache (src/shared/shared-names.ts has the logic). It runs on the
// public path only, on the cloud Firebase app, so its requests carry the same App Check token as the cloud
// model calls. Firestore Lite: plain reads and writes, no listeners, a much smaller bundle.

import type { FirebaseApp } from "firebase/app";
import {
  doc,
  getDoc,
  getFirestore,
  increment,
  serverTimestamp,
  setDoc,
  writeBatch,
  type Firestore,
} from "firebase/firestore/lite";
import type { SharedNameStore, SharedStep, VoteField } from "../shared/shared-names";

/** Reads give up after this long; the ladder then names the controls itself. */
const READ_TIMEOUT_MS = 2_500;

function within<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("shared names timed out")), ms);
    p.then(
      (v) => (clearTimeout(t), resolve(v)),
      (e: unknown) => (clearTimeout(t), reject(e instanceof Error ? e : new Error(String(e)))),
    );
  });
}

/**
 * `signIn` resolves to the anonymous user's uid. It is passed in because the extension must use
 * `firebase/auth/web-extension` while the hosted Try it page uses `firebase/auth`.
 */
export function firestoreStore(app: FirebaseApp, signIn: () => Promise<string>): SharedNameStore {
  let db: Firestore | null = null;
  let uid: Promise<string> | null = null;
  const ready = async (): Promise<{ db: Firestore; uid: string }> => {
    db ??= getFirestore(app);
    uid ??= signIn().catch((err: unknown) => {
      uid = null; // Try again on the next batch.
      throw err;
    });
    return { db, uid: await uid };
  };

  return {
    async read(ids) {
      const { db } = await ready();
      const snaps = await within(Promise.all(ids.map((id) => getDoc(doc(db, "names", id)))), READ_TIMEOUT_MS);
      const out = new Map<string, unknown>();
      for (const s of snaps) if (s.exists()) out.set(s.id, s.data());
      return out;
    },

    async create(id: string, name: string, step: SharedStep) {
      const { db } = await ready();
      // On a doc that already exists this is an update, which the rules refuse: names are create-only.
      // No uid: the doc is readable by anyone signed in, so it never says who wrote it.
      await setDoc(doc(db, "names", id), { name, step, right: 0, wrong: 0, createdAt: serverTimestamp() });
    },

    async vote(id: string, field: VoteField) {
      const { db, uid } = await ready();
      // The +1 and this user's vote doc land together or not at all; the rules check both.
      const b = writeBatch(db);
      b.update(doc(db, "names", id), { [field]: increment(1) });
      b.set(doc(db, "names", id, "votes", `${uid}_${field}`), { uid, field, createdAt: serverTimestamp() });
      await b.commit();
    },
  };
}
