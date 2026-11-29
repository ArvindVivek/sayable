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

1. The content script classifies the page (password or payment fields).
2. The service worker computes the verdict from the URL, host lists, incognito, the user's switch, Remote Config `extra_private_hosts`, and the top page; an unknown frame is private.
3. `labelBatch` sends private requests only to `nameOnDevice`, which uses the manual gate and throws away any answer whose `inferenceSource` is not on-device.

Nothing from a private page is cached for sharing, logged, or sent. Rules and on-device runs are only counted.

## Trust rules

- Never overwrite a site's name. If the site names a control later, Sayable's name is removed.
- Apply only medium or high confidence. Low confidence counts as "No name found".
- Every name is marked "suggested" (a setting can put it in the name itself).
- Names the user types are stored by element signature and always win; "Wrong" (Alt+Shift+N, then clear the box) removes Sayable's name and puts the control on a local deny list.

## Cache

`LabelCache` in `chrome.storage.local`, keyed by origin plus element signature (tag, icon key, attributes, position). Entries carry the prompt version, so a prompt change invalidates them, and expire after 30 days.

## Remote Config keys

`cloud_enabled`, `cloud_model` (default `gemini-3.5-flash-lite`), `max_ladder_step`, `batch_size`, `min_inject_confidence`, `extra_private_hosts`, `shared_cache_enabled`, `prompt_version`. All have in-code defaults, so the extension works with no Firebase project.

## Popup

One screen, plain English, Lucide icons, no emojis. Badge: "On this device only", "Used Google's cloud", "On this device", or "No AI needed yet". Counts per source. Five switches. A download button for the on-device model with progress. The last 50 cloud requests with their exact text.
