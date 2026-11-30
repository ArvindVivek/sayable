// The two seams between the UI and features that are built elsewhere. The UI calls these functions and
// nothing else for these two jobs, so each feature is wired, or swapped, in one place.
//
//   onWrongName(id)     the "Wrong name" button on each row of the popup's names list
//   onTryItToggle(on)   the "Try Sayable on this page" switch on the landing page and the demo sites

/**
 * The user pressed "Wrong name" on one name in the popup's list.
 *
 * `id` is the control's cache signature: the same value as `ControlContext.sig`, the `sig` of a
 * `shared-vote` message, and the `id` of a row from the content script's "sayable:list-names" reply
 * (src/content/names.ts).
 *
 * Resolve `true` once the name is gone from the page; the popup then removes the row and says so.
 * Resolve `false` when nothing was done; the popup then tells the user how to remove the name by hand
 * (move focus to the control, press Alt+Shift+N, clear the box).
 *
 * STUB: does nothing and resolves `false`. To wire it: send `{ type: "sayable:wrong-name", id }` to the
 * tab's top frame, and there call `namer.markWrong(elementFor(id))` (`elementFor` is exported from
 * src/content/names.ts). `markWrong` already removes the name, remembers the mark on this computer, and
 * casts the shared-cache vote on a public page.
 */
export async function onWrongName(_id: string): Promise<boolean> {
  return false;
}

/**
 * The visitor flipped "Try Sayable on this page" on a hosted page (no extension needed).
 *
 * Resolve `true` when a naming engine took the job. The page script (src/site/site.ts) then only draws
 * the on-screen tags and the status line, and waits for names to appear on the page. Resolve `false`
 * when no engine is loaded; the page script then names what Sayable's built-in rules can name, in the
 * page, with no network request, and says so.
 *
 * Today this hands over to `window.SayableTryIt` (src/tryit/tryit.ts, loaded by a page as tryit.js)
 * when that script is on the page. The landing page does not load it: its six demo buttons are all
 * ones the built-in rules can name, so the hero answers at once and makes no request.
 */
export async function onTryItToggle(on: boolean): Promise<boolean> {
  const engine = typeof window === "undefined" ? undefined : window.SayableTryIt;
  if (!engine) return false;
  if (on) void engine.start();
  else engine.stop();
  return true;
}
