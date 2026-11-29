# Design

## Parts (Chrome MV3)

| Part | File | Job |
|---|---|---|
| Content script (all frames) | `src/content/content.ts` | Reports page privacy, runs the `Namer`, draws tags, handles Alt+Shift+N |
| Scanner | `src/content/scan.ts` | Finds eligible controls with no accessible name (`dom-accessibility-api`), walks open shadow roots |
| Context builder | `src/content/context.ts` | Builds the model's input: tag, whitelisted attributes, nearest heading, nearby text, toolbar position. Never field values, never query strings |
| Namer | `src/content/namer.ts` | Cache, then rules, then model batches; applies names; `MutationObserver` for single-page apps; the site's own name always wins |
| Inject | `src/content/inject.ts` | `aria-label` plus `aria-description="suggested"`, with `data-bn*` markers so Sayable only ever removes its own names |
| Service worker | `src/sw.ts`, `src/sw/state.ts` | Per-tab and per-frame state, the frame verdict (stricter of frame and top page), privacy enforcement, screenshot crops, cloud log |
| Offscreen document | `src/offscreen/offscreen.ts`, `ai.ts` | Firebase AI Logic, App Check, Remote Config, crops with canvas |
| Popup | `src/popup/popup.ts` | Badge, counts, switches, on-device model download, "Sent to Google's cloud" log |

## Messages

`page-report` → SW returns the verdict and settings. `label-request` → SW enforces privacy, adds crops, forwards `offscreen-label` to the offscreen document. `labels-applied` → SW updates counts. `get-tab-state` → popup. `rename-focused` → content script, top frame. Messages for the offscreen document carry `target: "offscreen"`.

## Privacy, three times over

1. The content script classifies the page (password, card, and one-time-code fields, including inside open shadow roots and same-origin frames). It checks again on every DOM change and before every request; the first private signal makes the frame private and tells the service worker before any further request.
2. The service worker computes the verdict from the URL, host lists (trailing dots removed; every IP literal is private), incognito, the user's switch, Remote Config `extra_private_hosts`, and the top page. It keeps a sticky record per tab, frame, and page URL; an unknown frame, or a record for another page, is private, and a request's own flags can only make it stricter.
3. `labelBatch` sends private requests only to `nameOnDevice`, which uses the manual gate and throws away any answer whose `inferenceSource` is not on-device. `nameHybrid` checks the host against Remote Config's private list again once it has loaded.

Screenshots show every frame, so crops of a public request are taken only when every frame in the tab (from `webNavigation.getAllFrames`) has a current public record; crops of a private request stay on the device. The asking tab must be the active tab, on the same page, before and after the capture. A frame with no content script (for example `about:blank`) has no record, so its tab gets no cloud crops: this is the deliberate fail-closed cost.

Only the extension may message the offscreen document (no `sender.tab`, our own id and origin), and a request without the service worker's `enforcedBy` mark is treated as private.

Model answers are untrusted: page text in the prompt is JSON-quoted or flattened to one line, and `rejectLabel` drops names that are too long, look like a URL or an instruction, or contradict the control (a close button named "Confirm purchase").

Nothing from a private page is cached for sharing, logged, or sent. Rules and on-device runs are only counted.

## Trust rules

- Never overwrite a site's name. If the site names a control later, Sayable's name is removed.
- Apply only medium or high confidence. Low confidence counts as "No name found".
- Every name is marked "suggested" (a setting can put it in the name itself).
- Names the user types are stored by element signature and always win; "Wrong" (Alt+Shift+N, then clear the box) removes Sayable's name and puts the control on a local deny list.

## Cache

`LabelCache` in `chrome.storage.local`, keyed by origin plus element signature (tag, icon key, attributes, position). Entries carry the prompt version, so a prompt change invalidates them, and expire after 30 days.

## App Check and release builds

- **Production uses reCAPTCHA Enterprise.** The cloud app should be protected by App Check with the reCAPTCHA Enterprise provider, and the Firebase AI Logic API should enforce App Check.
- **Owner-blocked:** reCAPTCHA cannot load in an MV3 extension page (remote scripts are not allowed), and App Check does not accept a `chrome-extension://` origin. The project owner has to decide on the fix; it cannot be done in this repo.
- **Planned fallback:** a small hosted page on the project's own domain runs reCAPTCHA Enterprise and App Check, and the offscreen document loads it in an iframe and gets tokens from it with `postMessage`.
- **Debug tokens are for local testing only.** `npm run build:dev` (or `SAYABLE_DEV=1`) is the only build that inlines `SAYABLE_APPCHECK_DEBUG_TOKEN`. `npm run build` refuses to run if a token is set, emits no sourcemaps, and fails if `dist/` has a sourcemap or an inlined token. `tests/build.test.ts` runs the real build to prove it.
- Until the hosted page exists, a release build has no App Check token, so the cloud step only works against a project that does not enforce App Check.

## Remote Config keys

`cloud_enabled`, `cloud_model` (default `gemini-3.5-flash-lite`), `max_ladder_step`, `batch_size`, `min_inject_confidence`, `extra_private_hosts`, `shared_cache_enabled`, `prompt_version`. All have in-code defaults, so the extension works with no Firebase project.

## Popup

One screen, plain English, Lucide icons, no emojis. Badge: "On this device only", "Used Google's cloud", "On this device", or "No AI needed yet". Counts per source. Five switches. A download button for the on-device model with progress. The last 50 cloud requests with their exact text.
