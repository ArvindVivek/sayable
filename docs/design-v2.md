# Design v2: look, feel, and copy (extension, landing page, demo sites)

Written 2026-11-29. This replaces the visual parts of `design.md`; the naming ladder, privacy rules, and ARIA behavior there still hold. Research behind it: `../../buildhybridai-2026/docs/research/design-skills/`. Tags: **V** = measured or checked this session, **I** = inferred, **M** = from memory.

## 1. Brand idea

**Sayable is a label maker for the web: black tape, white letters, one highlighter yellow, stuck beside every button a website forgot to name.**

- **Why a label maker.** The product does one thing: it puts a name on something that has none. Label tape is also the highest-contrast object in any office, which suits users with low vision and reads clearly on video.
- **Why yellow.** A highlighter marks what someone added to a page. Here yellow always means "Sayable added this".
- **Where the boldness goes.** The name tag on the page. The popup, options page, and landing page are black type on white, with almost no decoration.
- **What it must not look like.** A chat product (today's logo is a blue chat bubble) or a warning system (today's privacy note is a yellow alert box, though it is good news).

## 2. Color tokens

CSS custom properties in `popup.css`, the options page, and the landing page. The in-page tag uses fixed values because it sits on someone else's page.

| Token | Light | Dark | Used for |
|---|---|---|---|
| `paper` | `#FFFFFF` | `#141414` | backgrounds |
| `wash` | `#F4F4F2` | `#202020` | quiet rows, code and log blocks |
| `ink` | `#141414` | `#FFFFFF` | text, primary buttons, switch track when on, focus ring |
| `ink2` | `#4A4A4A` | `#C9C9C9` | secondary text |
| `edge` | `#6E6E6E` | `#8C8C8C` | control borders (needs 3:1) |
| `marker` | `#FFD60A` | `#FFD60A` | tag edge, switch thumb when on, the download button; text on it is always `#141414` |
| `link` | `#1F3FBF` | `#A9BCFF` | text links, always underlined |
| `alert` | `#A8201A` | `#FF9C94` | real errors only (a failed download), always with an icon and words |

Measured WCAG contrast (V; AA text needs 4.5, large text and UI shapes need 3):

| Pair | Light | Dark |
|---|---|---|
| `ink` on `paper` / `wash` | 18.42 / 16.73 | 18.42 / 16.29 |
| `ink2` on `paper` / `wash` | 8.86 / 8.05 | 11.13 / 9.84 |
| `link` on `paper` / `wash` | 8.33 / 7.56 | 9.93 / 8.79 |
| `alert` on `paper` | 7.28 | 9.15 |
| `edge` against `paper` / `wash` | 5.10 / 4.63 | 5.48 / 4.85 |
| Primary button: `paper` text on `ink` | 18.42 | 18.42 |
| `#141414` text on `marker` | 13.05 | 13.05 |
| `marker` against `paper` | **1.41 (fails 3:1)** | 13.05 |
| Tag: white text on tape `#141414`; yellow edge against tape | 18.42; 13.05 | same |

**Fix for the one failure:** in light mode yellow is never text and never the only edge of a shape. It is a fill behind `#141414` or a line that touches `#141414`.

**The tag on any page (V).** Tape luminance is 0.007 and marker luminance is 0.694, so the tape has 3:1 or more on any background lighter than luminance 0.121 and the yellow edge has 3:1 or more on any background darker than 0.198. One of the two always passes on a solid color. Measured on the demo sites: tape on the three page colors 16.31 to 17.65; yellow edge on bank navy 9.33, shop moss 6.90, form plum 7.89; on mid-gray `#777777` tape 4.11 and edge 3.17. Photos get the white outer ring and the shadow as well.

## 3. Type

**Atkinson Hyperlegible Next (variable, `wght` 200–800) and Atkinson Hyperlegible Mono (`wght` 200–800), both OFL, both on Google Fonts (V).** The family was made by the Braille Institute for readers with low vision (M), so the typeface comes from the audience. Bundle the `woff2` files in the extension and on the site; make no font request to a third party.

| Role | Size / line height | Weight |
|---|---|---|
| Landing h1 | `clamp(2.5rem, 5vw + 1rem, 4.25rem)` / 1.05, `letter-spacing: -0.02em` | 800 |
| Landing h2; options h1 | 1.75rem / 1.2 | 700 |
| Landing and options body | 1.125rem / 1.6, at most 66ch | 400 |
| Popup status sentence | 1.25rem / 1.3 | 700 |
| Popup and options row label | 0.9375rem / 1.35 | 600 |
| Hint, meta | 0.875rem / 1.45 (the floor; nothing smaller) | 400 |
| Counts | 0.9375rem, `font-variant-numeric: tabular-nums` | 700 |
| Keys, the screen-reader transcript, logged requests | Mono 0.875rem / 1.5 | 500 |
| In-page tag | `600 13px/16px system-ui` | 600 |

- Mono is used only where the text is literal: a key, spoken output, an exact request. Not as decoration.
- The in-page tag stays on `system-ui`: a font declared inside a shadow root does not load, and adding a font to someone else's page is not ours to do (I).
- All sizes in `rem` so Chrome's font-size setting and 200% zoom work. Sentence case everywhere; no all-caps labels (today: "NAMED ON THIS PAGE", "SETTINGS").

## 4. Spacing, radius, elevation

- **Spacing:** 4, 8, 12, 16, 24, 32, 48, 72. Popup padding 16px; landing content max width 1080px with 20px side gutters on phones.
- **Radius:** 4 for tags (tape has near-square corners), 8 for buttons and inputs, 12 for panels. The switch track is the only pill.
- **Elevation:** flat, 1px or 2px borders. One shadow in the whole product, on the in-page tag: `0 1px 2px rgba(0,0,0,.4)`.
- **Targets:** every popup and options row is at least 44px tall; icon buttons are 44 by 44px.

## 5. Icons and logo

Lucide (ISC), inline SVG, `stroke-width: 2`, `currentColor`, 16px in the popup and 20px on pages. Names checked in the Lucide repo (V): `lock` private page, `cpu` made on this computer, `cloud` Google's cloud, `list-checks` built-in rules, `pencil` named by you, `eye` show names, `keyboard` shortcut, `settings` settings, `download` download, `external-link`, `mic` voice control, `volume-2` screen reader, `rotate-ccw` reset, `info`, `check`, `x`. Every icon sits next to words; none carries meaning alone.

**Logo.** A black rounded square holding a yellow label with a small pointer on its bottom edge and one black bar where the text would be: the in-page tag, drawn large. At 16px drop the bar. Wordmark: "Sayable" in Atkinson Hyperlegible Next 800. Replace `static/icons/icon-16.png`, `icon-48.png`, `icon-128.png` from one SVG source (add a 32px size).

## 6. Motion

| Moment | Motion | With `prefers-reduced-motion: reduce` |
|---|---|---|
| A tag appears | opacity 0 to 1 and a 4px move away from its control, 160 ms, `cubic-bezier(0.16, 1, 0.3, 1)` | appears with no move |
| A tag leaves | opacity to 0, 100 ms | instant |
| Switch | thumb slides 120 ms | instant |
| Landing hero (the one authored moment) | after "Turn on Sayable", six tags attach 90 ms apart and each transcript line changes as its tag lands | all six at once |
| Model download | a determinate bar and a percent; no shimmer | same |

Nothing animates when the popup opens. Focus rings never animate. No scroll-triggered effects on the landing page.

## 7. Accessibility floor (applies to every surface)

- **Focus ring:** `outline: 3px solid var(--ink); outline-offset: 2px`, plus `box-shadow: 0 0 0 7px var(--marker)` as a second tone. The outline alone meets WCAG 2.4.13 (18.42:1). Windows high-contrast mode removes the shadow and recolors the outline, so the ring survives.
- **Switches:** `<input type="checkbox" role="switch">` inside a `<label>` that is the whole row. The label text never changes. State shows three ways: thumb position, track fill (`paper` with a 2px `edge` border when off, solid `ink` when on), and the word "On" or "Off" at the row's end. Space toggles.
- **Status:** the popup's status sentence is `role="status"`, so opening the popup reads it. Counts are a plain list, not live.
- **Forced colors:** leave `forced-color-adjust: auto`. Every filled shape (tag, switch, button, chip) also has a border, so its outline remains.
- **`prefers-contrast: more`:** `ink2` becomes `ink`, `edge` becomes `ink`.
- **On the page:** the tag layer is `aria-hidden="true"`, `pointer-events: none`, never focusable, and hidden in print. Sayable adds no controls to a page and does not touch the site's own focus styles.
- **Browser surfaces:** `::selection { background: #FFD60A; color: #141414 }`, `text-underline-offset: 3px`, `accent-color: var(--ink)`, `color-scheme: light dark`.

## 8. Surfaces

### 8.1 Popup (`static/popup.html`, `popup.css`, `src/popup/popup.ts`)

360px wide and at most 520px tall, so it never scrolls (Chrome caps a popup at 600px; today's is about 815px, V from `popup-bank.png`). Order, top to bottom:

1. **Header.** Logo 24px, "Sayable", and a `settings` icon button named "Settings" that opens the options page.
2. **Status** (the focal point). The site name in `ink2`, then one sentence at 1.25rem bold:
   - "7 controls named on this page."
   - "7 controls named on this page. 2 still have no name."
   - "Every button and link on this page already has a name."
   - "Sayable is off on this site."
3. **Where it happened**, one line with an icon:
   - `cpu` "All names were made on this computer."
   - `cloud` "2 names came from Google's cloud." with the link "See what was sent".
   - `list-checks` "All names came from built-in rules. No AI was needed."
   - Private page: a solid `ink` chip with `lock` and `paper` text, "Private page. Nothing from this page leaves this computer.", then the reason on the next line ("This page has a password field.").
4. **"Where the names came from"**, a closed `<details>`. Inside, only the sources that were used, in fixed order with right-aligned counts: "Built-in rules", "AI on this computer", "Google's cloud", "Remembered from before", "Named by you".
5. **Three switches:** "Name controls on this site", "Show names on screen" (hint: "For voice control. Say the name you see."), "Keep this site on this computer".
6. **Setup row,** only when Chrome's model is missing: "AI on this computer isn't set up yet." with the button "Set up" (opens the options page).
7. **Footer:** the link "All settings" and, in Mono, `Alt` `Shift` `N` followed by "name the control in focus".

- **Loading:** the same layout with a `wash` bar where the sentence goes and the switches disabled. Not a spinner alone in an empty box (today: `.loading { min-height: 360px }`).
- **Page Chrome blocks:** "Sayable can't run on this page." then "Chrome doesn't let extensions change its own pages or the Web Store." No switches.
- **Error:** "Sayable couldn't load. Close this window and open it again."
- **Words:** say "this computer" everywhere (today's copy mixes "device", "my device", and "computer").

### 8.2 The name tag: how you see and hear that a name was suggested (`src/content/tags.ts`)

**Heard:** the control gets the name plus the description "suggested", so a screen reader says "Print, button, suggested". No sound, no extra announcement.

**Seen** (when "Show names on screen" is on):

```
        ┌──────────┐
        │ Print    │   tape #141414, text #FFFFFF 600 13px/16px, padding 3px 7px, radius 4px
        └────▾─────┘   2px #FFD60A edge with a 6px pointer, 1px #FFFFFF outer ring, the one shadow
          [ icon ]     4px gap between pointer and control
```

- **Text:** the exact name, as it is spoken. No "Name:" prefix. Cut at 28 characters with an ellipsis.
- **Three kinds, told apart by fill and border, not hue alone:**
  - Suggested by Sayable: black tape, white text, solid yellow edge.
  - Named by you: white tape, `#141414` text, 2px `#141414` edge, a `pencil` glyph before the text.
  - No name found (if time, on keyboard focus only): white tape, dashed `#141414` edge, "No name yet. Press Alt+Shift+N."
- **Placement.** Today tags land above some controls and below others, and "Phone" covers the Email field (V, `form-tags.png`). New rules, in order:
  1. Above the control, left edges aligned, pointer aimed at the control's center.
  2. All controls in one row use the same side. If above does not fit for one, the whole row goes below.
  3. If two tags in a row would overlap, the later one moves to a second tier and gets a 1px yellow leader line back to its control.
  4. A tag never covers another unnamed control or the text inside a field; if nothing fits, place it at the control's right.
  5. Hide a tag while its control is off screen or covered.
- **Renaming** stays a browser `prompt` (`content.ts:114`): it is the dialog every screen reader and voice tool already handles, and it keeps the promise that Sayable adds no widgets to a page. New text: "Name this control. Your name stays on this computer and always wins." When the name is Sayable's, add: "Clear the box to remove Sayable's name."

### 8.3 Options page (new: `static/options.html`, declared as `options_ui` with `open_in_tab: true`)

One left-aligned column, 680px wide, `paper` background, h2 sections separated by space and a hairline. No cards.

1. **"Naming":** "Name controls on every site", "Show names on screen", and `Say "suggested" after each name` with the example line in Mono: `Search, button, suggested`.
2. **"Where names are made"**, a numbered list because the order is real:
   1. "Built-in rules. Sayable reads what is already there: the icon's name, a tooltip, the link address."
   2. "AI on this computer. Chrome's built-in model reads the control. Nothing leaves this computer." Then the model status (keep today's four messages) and the button "Download the model (about 2 GB)", which becomes a bar with "Downloading, 43%. You can close this tab; the download keeps going."
   3. "Google's cloud, for hard ones on public pages." Then the switch "Ask Google's cloud for hard ones on public pages" and "Never on a page with a password field or a sign-in, and never on a site you keep on this computer."
3. **"Sites kept on this computer":** a list with "Remove" per site. Empty: "No sites yet. Open Sayable on a site and turn on 'Keep this site on this computer'."
4. **"Sent to Google's cloud"** (`id="sent"`): per entry the site, the time, then "Sent" and "Answer" as Mono blocks on `wash`. Button "Clear this list". Empty: "Nothing has been sent."
5. **"Names you typed":** site, name, "Remove". Empty: "You haven't named anything yet. Move focus to a control and press Alt+Shift+N."
6. **"Keyboard shortcut":** "Alt+Shift+N names the control in focus." and the button "Change the shortcut" (opens `chrome://extensions/shortcuts`).
7. **"Is this an overlay?":** the four points from `b-sayable.md` lines 35–38, word for word.

### 8.4 Landing and download page (new: `test-site/index.html`; Hosting serves `test-site`, V `firebase.json:3`)

- **Top bar:** logo, "Sayable", links "Demo sites" and "Source".
- **Hero.** h1: "Names for the buttons websites forgot to name." Body: "When a button has no name, a screen reader says only 'button', and voice control has nothing to click. Sayable is a Chrome extension that works out the missing name on your computer and adds it."
- **Hero object, live, not a picture:** a toolbar of six real icon buttons with no names, inside a group named "Demo: six buttons with no names". Beside it, a list titled "What a screen reader says" in Mono: "button" six times. Below, one large switch: "Turn on Sayable". When on, tags attach and the lines become "Search, button, suggested", "Print, button, suggested", and so on. Run the real rules code here; if it cannot be bundled in time, caption the block "Example".
- **Buttons:** "Download Sayable for Chrome" (yellow fill, `#141414` text, 2px `#141414` border) and "Try the demo sites" (white, 2px border). Under them: "Free and open source. Works in Chrome on a computer."
- **"Why it matters":** two sentences with links, no row of big numbers: "In WebAIM's survey of screen-reader users, confusing links and buttons rank third among problems, ahead of missing alt text. Its 2026 scan found empty buttons on 30.6% of home pages and empty links on 46.3%." (Figures from `b-sayable.md` lines 10–11.)
- **"Install in four steps"** (numbered): "Download the zip and unzip it." "Open chrome://extensions." "Turn on Developer mode." "Choose 'Load unpacked' and pick the folder." One real screenshot of that Chrome page.
- **"Where each name is made":** the three steps from 8.3, each ending with what leaves the computer: "Nothing.", "Nothing.", "The control's HTML, with typed values and personal text removed. You can read every request." (Match the wording to what the code sends.)
- **"Is this an overlay?":** the same four points.
- **"Try it on three demo sites":** three rows, each with a real screenshot (tags showing), the site name, and one line: bank "A password page. Watch Sayable stay on this computer.", store "Icon buttons, and arrows drawn only with CSS.", form "Fields with no labels, and content that loads later."
- **Footer:** "Sayable suggests names and can be wrong. A site's own names always win." and "A hackathon project. Apache-2.0."
- **Phone:** one column in the order above; the hero object comes before the buttons.

### 8.5 Demo sites (`test-site/site.css`, `bank.html`, `shop.html`, `form.html`)

Three companies, three looks, none of them Sayable's black and yellow, so the tags stand out on each. **Restyle with CSS only.** Keep every id, class, attribute, `href`, heading, and the controls' inner markup, because `answers.json` and the rules read them. Run the e2e suite after the restyle.

| | Maple Credit Union (`bank.html`) | Fern and Field (`shop.html`) | Neighborhood Newsletter (`form.html`) |
|---|---|---|---|
| Page / text | `#F6F4EF` / `#1C2430` (14.21) | `#F4F1E8` / `#1E2A22` (13.19) | `#FBFAF7` / `#23212B` (15.20) |
| Brand color | navy `#12324F`, white on it 13.17 | moss `#2E4A39`, white on it 9.75 | plum `#5B2A4E`, white on it 11.13 |
| Accent | maple `#A3341F` (6.84 on white) | clay `#E7B36A` under `#1E2A22` text (7.84) | none |
| Muted text | `#55606E` (5.82) | `#5A6659` (5.34) | `#625E6E` (6.01) |
| Fonts (OFL, V) | Source Serif 4, Source Sans 3 | Fraunces, Hanken Grotesk | Newsreader, Public Sans |

- **Bank.** Navy `header.bar` with the name in Source Serif 4 and the icon links at the right. `.tx` table: hairlines, no stripes, amounts right-aligned in tabular numerals, dates muted. Toolbar and `.row-menu` buttons are 40px squares with a 1px `#55606E` border. The password form sits in a white panel with a navy "Confirm" button.
- **Store.** Clay `.promo` strip; oat header with a centered wordmark in Fraunces; two columns on desktop (photo left, details right). Replace the gray "Photo 1 of 4" box with a real CC0 jacket photo as the `.slide` background, saved locally at 2x with its source in `test-site/CREDITS.md` (fallback: our own flat SVG jacket). Round 44px arrows over the photo. `$129.00` in Fraunces 2rem. "Add to bag" is solid moss with white text; clay alone would not show against the page (1.68, V).
- **Form.** A centered 560px column under a newsletter masthead in Newsreader with a double rule. Fields 48px tall, 1px `#625E6E` border, 8px radius. The `#f3.subscribe` div looks like a plum button. "Saved drafts" is a plain ruled list.
- **Icons.** Today they render as letters and boxes (V, `shop-plain.png`). Draw each with a CSS mask of a local Lucide SVG on the existing class: `fa-envelope` `mail`, `fa-print` `printer`, `filter_list` `list-filter`, `lucide-search` and `bi-search` `search`, `fa-gear` `settings`, `more_vert` `ellipsis-vertical`, `menu` `menu`, `fa-bell` `bell`, carousel arrows `chevron-left` and `chevron-right`. Hide ligature words with `font-size: 0`, never `display: none`, which would change the control's name. The picture must match what the class says. For `fa-x-twitter` use the X glyph from Simple Icons (CC0, M: confirm the license file first); Lucide has no brand marks.
- **Demo banner.** Keep the text. Make it one slim line at the very top, `#141414` on `#FFE98A` (15.15), 0.875rem.
- **Believable, not borrowed.** The three names are made up and copy no real company's logo, color, or layout. Addresses use `.example`.

## 9. What changes from the current screenshots

| Now (screenshot) | Change | Why |
|---|---|---|
| Popup about 815px tall, scrolls (`popup-bank.png`) | 520px at most; log and extra settings move to the options page | Chrome caps popups at 600px |
| Six equal gray count tiles | One sentence, then a closed list of the sources used | The count is the answer; the split is detail |
| Yellow box for a private page | Black chip with a lock | It is reassurance, not a warning |
| Blue native checkboxes | Switches with "On" / "Off" words | State without color; one row, one target |
| All-caps section labels; system font | Sentence case; Atkinson Hyperlegible Next | Easier to read; the face fits the audience |
| Blue chat-bubble logo | Yellow label on black | Says "label", not "chat" |
| Tags above and below at random; one covers a field (`form-tags.png`) | Same side per row, second tier with leader, pointer | You must see which control a name belongs to |
| Tags: 12px text, no pointer | 13px, pointer, white ring, shadow | Readable on video and on dark headers |
| Demo sites look like wireframes; glyph icons (`shop-plain.png`, `bank-tags.png`) | Three finished sites with real icons, fonts, and a photo | The fix has to be shown on sites that look real |
| No landing page; no options page | Both | Judges arrive at the hosted link first |

## 10. How a reviewer sees it

Three moments in the video should make a judge stop, in script order (`b-sayable.md` section 6). **First, the private page (about 0:35):** the popup opens on the bank, which now looks like a real credit union, and its largest line, on a black chip with a lock, reads "Private page. Nothing from this page leaves this computer." with the reason beneath it. **Second, the labels land (about 1:10):** VoiceOver has just read "button, button, button"; with "Show names on screen" on, six black-and-yellow labels attach to the toolbar one after another: "Download statement", "Print", "Filter", "Search", "Settings", "Sign out". The speaker says "Click Download statement" and the PDF downloads; the pointer under each label makes it plain which icon each name belongs to. This is the frame people will remember. **Third, the cloud proof (about 1:40):** on Fern and Field the same line reads "2 names came from Google's cloud.", and one click on "See what was sent" opens the full list with the exact request and answer. That list now lives on the options page, so the script's "open the log in the popup" step becomes that one click. A judge who opens the hosted link gets the second moment live by flipping "Turn on Sayable".

## 11. Build order and checks

Build in this order, because the video shows them in this order of screen time: 1. tag style and placement (`tags.ts`); 2. demo-site CSS, fonts, icon masks; 3. popup; 4. landing page; 5. logo and icons; 6. options page.

Before calling it done: the e2e suite against `answers.json` passes with no change to expected names; a popup screenshot in each state (public, private, off, loading, blocked page) is under 600px tall with no scrollbar; a Tab walk of the popup, options, and landing pages shows the ring on every stop; VoiceOver reads the status sentence when the popup opens; Chrome DevTools rendering checks pass for forced colors, reduced motion, and dark mode; every page works at 200% zoom and at 390px wide; screenshots at 1440 and 390 wide are judged honestly, with what still looks off written down.

## 12. Design v3 (2026-11-29): what changed after the owner's review

The owner saw the first v2 build and asked for more: modern, glassy, with real motion. Sections 2, 3, 5 and 7 (color tokens, type, icons, the accessibility floor) and every line of copy still hold. These parts are replaced:

- **Surfaces (was section 4).** The popup, the options page and the landing page sit on a soft yellow wash with a faint grid (`.backdrop`), and their content sits on glass cards (`.card`, `.glass` in `static/sayable.css`): a mostly opaque fill, a 1px hairline, an inner highlight and a three-layer shadow. Radius is 16 for panels, 12 for cards, 10 for buttons. Text always sits on a fill that is at least 85% opaque. With `prefers-reduced-transparency`, forced colors, or no `backdrop-filter`, the cards are solid.
- **Motion (was section 6).** Springs (`--spring`) for entrances and presses, `--ease` for slides. Panels open with a small scale, fade and rise; rows stagger 30 to 40 ms apart; the popup's count ticks up; switch thumbs spring; buttons press to 0.97. While data loads, a shimmer skeleton holds the final layout (this replaces "no shimmer"). With `prefers-reduced-motion`, everything is a fade of 120 ms or less with no movement and no stagger.
- **The name tag (section 8.2).** The label tape, its colors and its measured contrast are unchanged. New: the tag pops out of its control with a spring, a small glass plate sits behind the tape so it stays clean on photos and dark bars, and a tag that changes side or tier fades into its new place. Placement gained three rules: a tag stays inside the window sideways; a tag stays off the page's own words when another side is free; a line too crowded for three tiers on one side is split, its right part above and its left part below.
- **The popup (section 8.1).** "Where the names came from" now lists each name under its source, with a "Wrong name" button on every name the user did not type, and a sixth source, "Named by others on this site". The names come from the page itself (`src/content/names.ts`, message `sayable:list-names`).
- **The landing page (section 8.4).** The hero is a browser-window mock in glass: tags spring onto unlabeled buttons while a screen-reader transcript types in. The "Try Sayable on this page" switch names the mock's real buttons with the built-in rules, in the page.

Two hooks are left for the shared name cache and the hosted demo, both in `src/popup/hooks.ts`: `onWrongName(id)` (a stub; the file says how to wire it to `Namer.markWrong`) and `onTryItToggle(on)` (hands over to `window.SayableTryIt` when that script is on the page).

How it is checked: `tools/ui/popup-check.mjs`, `tools/ui/options-check.mjs` and `tools/ui/site-axe.mjs` run axe-core and the keyboard, contrast and narrow-screen checks in a real browser; `tools/ui/docs-shots.mjs` loads the built extension, pictures the demo sites before and after, and writes `docs/screenshots/v2-*.png`.
