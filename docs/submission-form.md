# Devpost form draft

- **Title:** Sayable
- **Tagline:** Names for the buttons your screen reader just calls "button", on your device first.
- **Platform:** Web / Chrome extension.

## How we use Firebase AI Logic

- One `firebase/ai` model with `InferenceMode.PREFER_ON_DEVICE` names unlabeled controls with Gemini Nano in Chrome and falls back to `gemini-3.5-flash-lite` in the cloud on public pages (`src/offscreen/ai.ts:173`).
- One JSON schema is used for both the on-device and the cloud answer.
- On private pages (password or payment fields, banks, health, webmail, local addresses, incognito, or any site you mark), a manual `'LanguageModel' in self` + `availability()` gate runs an `ONLY_ON_DEVICE` model or nothing. This works around SDK issue #10635, so private pages never reach the cloud (`src/offscreen/ai.ts:81`, `:165`, `:250`).
- `inferenceSource` is checked on every answer: a private-page answer that did not come from the device is thrown away, and on public pages it drives the popup badge and the counts (`src/offscreen/ai.ts:251`, `:272`).
- App Check with the debug provider in an MV3 offscreen document, and Remote Config for the model name, the cloud kill switch, the confidence floor, and extra private hosts.

## Features

- A 5-step naming ladder: existing name, rules, Nano text, Nano image, cloud.
- Every name is announced as "suggested"; only medium and high confidence names are applied.
- "Show names on screen" tags for voice-control users.
- Rename any control with Alt+Shift+N; your name always wins.
- A per-site "Keep this site on my device" switch.
- A log of exactly what was sent to the cloud.
- Works on single-page apps and in iframes.
- Never overwrites a site's own names.

## Value

Screen-reader users rank confusing buttons and links as their #3 web problem, and empty buttons appear on 30.6% of home pages. Voice-control users can't say the name of a control that has none. Sayable fixes this on the user's side, today, privately, without waiting for every site to fix its code.

## Built during the period

All code, the demo pages, and the eval were written Nov 28–30, 2026. No pre-existing code. Open-source dependencies: `firebase`, `dom-accessibility-api`, `lucide-static`, esbuild. Apache-2.0.

## Owner to fill in

- Video URL, repo URL, hosted demo URL.
- Real eval numbers once Nano outputs are recorded (`npm run eval`); until then quote only the rules step: 25/30 named acceptably, 0 confident-wrong.
