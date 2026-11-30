# Firestore rules audit: `firestore.rules`

Run on 2026-11-29 with the `firebase-security-rules-auditor` skill (Firebase Agent Skills) against the shared name cache rules. The rules were written with the `firestore-rules-creation` skill, including its devil's-advocate pass.

**How the rules were checked**
- `npm run test:rules`: 28 attack and allow cases against the local Firestore emulator, all passing.
- `firebase deploy --only firestore:rules --dry-run`: compiled against project `sayable-hybrid`.

Treat these rules as a solid prototype, not a guarantee. The open findings below are listed honestly.

## Auditor output

```json
{
  "score": 4,
  "summary": "Strict create-only schema with exact keys, types, sizes, server time and uid bound to auth. Counter updates touch one field by exactly +1 and must land in the same batch as a new per-user vote doc (existsAfter/getAfter), so a user cannot loop a counter, vote twice, or change the name while voting. No deletes, no listing, vote docs unreadable. What remains: anonymous accounts are free, so one person can still mint many uids (Sybil) to squat a name or swing its counters until App Check is enforced on Firestore; and the stored uid links one install's shared names across sites.",
  "findings": [
    {
      "check": "The Update Bypass",
      "severity": "minor",
      "issue": "None found. Update allows only affectedKeys().hasOnly([field]) with field +1, so name, step, uid and createdAt cannot change after create. A batch raising both counters is refused because affectedKeys is then [right, wrong]. setDoc over an existing doc is an update and is refused.",
      "recommendation": "Keep the emulator tests ('refuses changing the name or any other field while voting', 'is create-only') in the gate whenever the rules change."
    },
    {
      "check": "Authority Source",
      "severity": "minor",
      "issue": "uid is client-supplied but must equal request.auth.uid on create, and the vote doc id must be request.auth.uid + '_' + field. No role or admin fields exist.",
      "recommendation": "None needed."
    },
    {
      "check": "Business Logic vs. Rules (Sybil / name squatting)",
      "severity": "moderate",
      "issue": "Anyone signed in can create the first name for any valid doc id, and doc ids are computable for any public page (sha256 of origin and the control's signature, both derivable from the page). Anonymous sign-in is free, so a script can make many uids: it can plant a misleading plain-text name and give it many 'right' votes so it keeps being served. Per-uid vote docs stop one account from voting twice, but not many accounts.",
      "recommendation": "Before a wide launch: (1) enforce App Check on Firestore (it is UNENFORCED today; AI Logic is already enforced), so only the real extension or the hosted page can write; (2) move writes to a Cloud Function with admin credentials and per-IP limits (needs the Blaze plan); (3) keep the Remote Config switch shared_cache_enabled as a kill switch. Client-side, a shared name is served at medium (not high), one 'Wrong' with no 'right' votes hides it, and a user's own name and their own 'Wrong' always win."
    },
    {
      "check": "Storage Abuse",
      "severity": "minor",
      "issue": "Every field is size- or value-capped: name 1-60 chars, step an enum, counters int starting at 0 and only +1, createdAt == request.time, exact key sets on names and votes. Doc ids must be 64 hex chars. The remaining exhaustion vector is many docs under many ids, which ties to the Sybil finding above.",
      "recommendation": "App Check enforcement and, later, a write quota in a Cloud Function."
    },
    {
      "check": "Type Safety",
      "severity": "minor",
      "issue": "name is string, step in an enum, right and wrong are int (a float 0.5 is refused), createdAt is timestamp, uid is string. Plain text is enforced: no '<', '>' or control characters, and no edge spaces. The client validates every doc on read again (src/shared/shared-names.ts validateShared), because rules can change.",
      "recommendation": "None needed."
    },
    {
      "check": "Field-Level vs. Identity-Level Security",
      "severity": "minor",
      "issue": "Counter updates are open to any signed-in user on purpose (votes come from other people, not the writer), but are bound to identity through the vote doc: the +1 needs !exists(vote) and existsAfter(vote) for this uid, and the vote doc needs the counter's getAfter to be exactly one more than get. A user can still give their own name one 'right'.",
      "recommendation": "Optionally refuse a 'right' vote when resource.data.uid == request.auth.uid."
    },
    {
      "check": "PII exposure (uid on the doc)",
      "severity": "moderate",
      "issue": "Each doc stores the writer's anonymous uid, and any signed-in user who can work out a doc id can read it. Someone who computes ids for a list of public pages could see that the same anonymous install wrote names on several of them. There is no email or name, and private pages are never shared, but for a privacy-first product this is a linkability leak.",
      "recommendation": "Drop uid from the readable doc: check request.auth != null on create and keep the writer's uid only in an unreadable subcollection, as the vote docs already do. Listing is already refused, so ids cannot be browsed."
    }
  ]
}
```

## Where the rules are tested
- `tests/rules/names.rules.ts`: the emulator suite. Run it with `npm run test:rules`; it needs Java.
- `tests/shared-names.test.ts`: the client side, with Firestore mocked. It covers read validation, servability (`right >= 2 && wrong * 2 < right`), the local re-check before serving, voting "right" only on an independent match, the publish word filter, and never touching the store on a private page.

## Fixed after the audit
- **uid on the doc (PII):** removed. `names` docs hold only `name, step, right, wrong, createdAt`; the rules refuse a `uid` field. One vote per person per counter is still enforced through `names/{id}/votes/{uid_field}`, which nobody can read.
- **Poisoning:** being served no longer votes "right". A client votes "right" only when its own Nano or cloud call gives the same normalized name. A name is served only with `right >= 2 && wrong * 2 < right` and when the local cross-check (src/shared/agree.ts) keeps it at medium; otherwise the ladder runs as if there were no doc. A writer alone can therefore never get a name served.
- **Names that could hold personal text:** a name is published only if every word is a generic control word or comes from the tag attributes, icon key, or heading (`publishable` in src/shared/shared-names.ts). Words from nearby text, such as a sender's name, keep the name on the device.
- **Still open:** many anonymous accounts can still vote together until App Check is enforced on Firestore; the production fix is a Cloud Function writer (see the README).
