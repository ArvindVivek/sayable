# Handoff: Sayable UI (from sayable-ui, 2026-11-29 19:05 PST)

State at commit 9739fed, verified by running: gate 437/437 tests (24 files), tsc 0 errors, eslint 0, build OK. Eval unchanged (rules 25/30, Nano 28/30, cloud 29/30, 0 confident-wrong; `npm run eval | tail -44 | md5` = 9205a811fb2871f5f5164711ccf59b65).

## Done (committed, not pushed, nothing deployed)
- The items listed as open are closed: `tests/tags.test.ts` 14/14, `tests/ui-assets.test.ts` 7/7, `tests/options.test.ts`, the tsc errors in `popup.ts` and `site.ts`, and `static/icons/icon-32.png` (all four icons re-rendered by `tools/ui/icons.mjs`).
- v3 look is on the popup, the options page and the landing page. The tag has its spring pop-in, glass plate and tier fade (`src/content/tags.ts`).
- The `buildUi` call is in `scripts/build.mjs`, so `npm run build` writes `dist/options.js` and `test-site/assets/site.js`.
- axe-core: 0 violations on popup (26 runs), options (7 runs) and landing. 24 pictures in `docs/screenshots/v2-*.png`; the demo before/after ones come from the real built extension.

## Left (none of it started)
1. "Wrong name" is still a stub: `src/popup/hooks.ts:23` returns false. Add a `sayable:wrong-name` handler beside `serveNames` (`src/content/names.ts:70`, registered at `src/content/content.ts:129`) that calls `namer.markWrong(await elementFor(document, location.origin, id))`, send it from `hooks.ts` with `chrome.tabs.sendMessage(tabId, msg, { frameId: 0 })`, and return true. The popup's row removal on true has never run in a browser.
2. Shared vote: add `voteWrong: (sig) => void send({ type: "shared-vote", sig, field: "wrong" }).catch(() => {}),` to the Namer deps after `src/content/content.ts:76`.
3. Download: add `test-site/sayable.zip` to `.gitignore` (after line 14) and the line "Unzip, open chrome://extensions, turn on Developer mode, click Load unpacked." at `test-site/index.html:94` (a steps list is already at `:112`).
4. Eval control s11: put sayable-ladder's "Size guide" dialog markup in `test-site/shop.html` before `:60`, style `.size-guide` and `.sheet-x` in `test-site/site.css`, then tell sayable-ladder "s11 in". The eval md5 changes by design.
5. `npm run build:judge` has not been run since the `buildUi` call was added. Run it once.
6. `README.md` still shows the old screenshots. The two screen recordings (popup opening, landing hero) exist only in the session scratchpad; re-record with `tools/ui/popup-check.mjs` and `tools/ui/site-shots.mjs review`.

## Gotchas
- The service worker refuses `get-tab-state` from a `popup.html` opened in a tab (`src/sw.ts:302`), so popup pictures come from `tools/ui/popup-check.mjs` with stubbed data.
- `static/sayable.css` and `test-site/assets/sayable.css` must stay byte-identical, like the fonts and the logo (`tests/ui-assets.test.ts`).
- After a change in `src/content/tags.ts` or `src/site/`, run `npm run build` and commit `test-site/assets/site.js`; then `node tools/ui/site-shots.mjs images` refreshes the three landing pictures.
- `scripts/eval-ladder.mjs` waits for `<sayable-tags>`: the host name is unchanged and it is still drawn only after `namer.start()` resolves.
- The check scripts need the site served first (`python3 -m http.server 8742 --directory test-site`); usage is at the top of each `tools/ui/*.mjs`.
