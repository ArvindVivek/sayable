# Build plan and status

Status as of 2026-11-28. Gate: 178/178 tests, 0 typecheck errors, 0 lint errors, build OK.

## Done

- Project setup: esbuild bundles, TypeScript strict, Vitest with jsdom, ESLint, `npm run gate`.
- Content script: scan, never-overwrite, site-wins, single-page-app observer, all frames, name tags that never overlap, Alt+Shift+N rename.
- Step 2 rules, icon dictionary, private-page classifier (password and payment fields, host lists, local addresses, incognito, user switch).
- Cache with prompt versioning, expiry, user names, and the "Wrong" deny list.
- Offscreen Firebase AI Logic host: on-device, hybrid, and cloud models; manual on-device gate; `inferenceSource` tripwire; App Check debug provider; Remote Config with defaults; image crops for step 4. Builds and runs with no Firebase config.
- Service worker: frame verdicts, enforcement, counts, cloud log.
- Popup with badge, counts, switches, on-device model download, cloud log.
- Demo pages (`test-site/`, 30 controls), answer key, offline eval, Playwright screenshots of the real unpacked extension.
- Docs, README, LICENSE.

## Blocked on the owner (needs a real Chrome profile or the cloud)

| Item | Why blocked | How to do it |
|---|---|---|
| Live Gemini Nano run | The build machine has no on-device model | Load `dist/` in the owner's Chrome, click "Get the on-device model" in the popup, open the demo pages |
| Real model outputs for the eval | Same | Replace `fixtures/model-outputs.json` with recorded outputs, set `"synthetic": false`, run `npm run eval` |
| Firebase project | No cloud allowed during the build | Create the project, enable AI Logic (Gemini Developer API), copy the web config to `src/offscreen/firebase-config.ts` |
| App Check | Needs the project | Register the app, add a debug token, put it in `.env.local` |
| Remote Config template | Needs the project | Publish the keys in `docs/design.md` with their defaults |
| Hosting the demo pages | No deploys allowed | `firebase deploy --only hosting` with `test-site/` as the public folder; on `localhost` the pages are private by design, so the cloud step only shows on a public URL |
| VoiceOver and Voice Control checks | Need a person and a Mac | Check "Download statement, button, suggested" and "Click Download statement" |
| Video and Devpost form | Owner | `docs/video-script.md`, `docs/submission-form.md` |

## Not built (cut from the spec)

- Side panel review list (Go to, Rename, Wrong per row). Rename is Alt+Shift+N; "Wrong" is the same prompt with the box cleared.
- Shared Firestore cache of public icon names (cut list item 1).
- The model download uses `LanguageModel.create()` with a progress monitor in the popup, not `initializeDeviceModel()` in a side panel.
