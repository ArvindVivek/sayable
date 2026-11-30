// "What a screen reader says": one line per control, read from the control itself, never typed in by hand.

/** The word a screen reader adds after a control's name. */
export function roleWord(el: Element): "button" | "link" {
  const role = (el.getAttribute("role") ?? "").trim().toLowerCase();
  if (role === "link") return "link";
  if (role === "button") return "button";
  return el.tagName === "A" && el.hasAttribute("href") ? "link" : "button";
}

/** "button" for a control with no name; "Search, button, suggested" once Sayable has named it. */
export function transcriptLine(el: Element): string {
  const name = (el.getAttribute("aria-label") ?? "").trim();
  const description = (el.getAttribute("aria-description") ?? "").trim();
  return [name, roleWord(el), description].filter(Boolean).join(", ");
}

/** The controls a transcript covers: the buttons and links inside the demo group, in page order. */
export function transcriptControls(group: ParentNode): Element[] {
  return Array.from(group.querySelectorAll("button, a[href], [role=button], [role=link]"));
}

/**
 * Writes one list item per control. Items are reused, and text is only set when it changed, so a screen
 * reader's place in the list survives an update. `data-named` lets the page style a line that has a name.
 *
 * A line that just gained a name is "typed in" (docs/15-design-v3.md). The whole line goes into the page
 * at once, so a screen reader never meets half a word; the typing is drawn by CSS, which uncovers one
 * character at a time. `--n` is the number of characters, and the line is set in a fixed-width font.
 */
export function renderTranscript(list: Element, controls: Element[]): void {
  const doc = list.ownerDocument;
  while (list.children.length > controls.length) list.lastElementChild!.remove();
  while (list.children.length < controls.length) list.append(doc.createElement("li"));
  controls.forEach((control, i) => {
    const item = list.children[i]!;
    const line = transcriptLine(control);
    const named = control.hasAttribute("aria-label");
    if (item.textContent !== line) {
      const text = doc.createElement("span");
      text.className = named ? "says-line is-typed" : "says-line";
      text.setAttribute("style", `--n: ${line.length}`);
      text.textContent = line;
      item.replaceChildren(text);
    }
    item.toggleAttribute("data-named", named);
  });
}
