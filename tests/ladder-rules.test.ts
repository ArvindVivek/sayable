import { describe, expect, it } from "vitest";
import { needsName } from "../src/content/scan";
import {
  closeSignal,
  iconKeyOf,
  isXShape,
  nameByRules,
  nameFromLinkTarget,
  normalizeSvgPath,
  wordsFromAttribute,
} from "../src/rules/ladder-rules";

function el(html: string): Element {
  document.body.innerHTML = html;
  return document.body.firstElementChild!;
}

describe("step 2 rules", () => {
  it("uses a child title first, at high confidence", () => {
    expect(nameByRules(el('<button><span title="Archive"></span></button>'))).toEqual({
      label: "Archive",
      confidence: "high",
      rule: "title",
    });
  });

  it("uses aria-describedby text at medium confidence", () => {
    document.body.innerHTML = '<button aria-describedby="d1"><svg></svg></button><p id="d1">Opens the calendar</p>';
    expect(nameByRules(document.querySelector("button")!)).toMatchObject({ label: "Opens the calendar", confidence: "medium" });
  });

  it("uses an SVG title or desc", () => {
    expect(nameByRules(el("<button><svg><title>download statement</title></svg></button>"))?.label).toBe("Download statement");
    expect(nameByRules(el("<button><svg><desc>Zoom in</desc></svg></button>"))?.rule).toBe("svg-title");
  });

  it("uses a child image's alt text", () => {
    expect(nameByRules(el('<a href="/x"><img alt="Cart" src="c.png"></a>'))).toMatchObject({ label: "Cart", rule: "img-alt" });
  });

  it("uses the icon dictionary for Font Awesome even when the icon is aria-hidden", () => {
    const r = nameByRules(el('<button><i class="fa-solid fa-gear" aria-hidden="true"></i></button>'));
    expect(r).toEqual({ label: "Settings", confidence: "high", rule: "icon-dictionary" });
  });

  it("uses the Material ligature text", () => {
    expect(nameByRules(el('<button><span class="material-icons" aria-hidden="true">more_vert</span></button>'))?.label).toBe(
      "More options",
    );
  });

  it("uses <use href='#icon-x'> sprite ids and ion-icon names", () => {
    expect(nameByRules(el('<button><svg><use href="#icon-print"></use></svg></button>'))?.label).toBe("Print");
    expect(nameByRules(el('<button><ion-icon name="share-outline"></ion-icon></button>'))?.label).toBe("Share");
  });

  it("says 'Share on' for brand icons inside a share group", () => {
    document.body.innerHTML = '<div class="share-bar"><a href="https://x.com/intent"><i class="fa-brands fa-x-twitter"></i></a></div>';
    expect(nameByRules(document.querySelector("a")!)?.label).toBe("Share on X");
  });

  it("turns data-testid words into a medium name", () => {
    expect(nameByRules(el('<button data-testid="download-btn"></button>'))).toEqual({
      label: "Download",
      confidence: "medium",
      rule: "attr:data-testid",
    });
    expect(nameByRules(el('<div data-action="addToWishlist" onclick=""></div>'))?.label).toBe("Add to wishlist");
  });

  it("names links from their target", () => {
    expect(nameByRules(el('<a href="/statements/2026-10.pdf"><svg></svg></a>'))).toMatchObject({
      label: "Statement 2026-10 PDF",
      confidence: "medium",
      rule: "link-target",
    });
  });

  it("names fields from placeholder, adjacent text, then autocomplete", () => {
    expect(nameByRules(el('<input placeholder="you@example.com">'))?.rule).toBe("placeholder");
    document.body.innerHTML = "<div><span>Phone:</span><input type=text></div>";
    expect(nameByRules(document.querySelector("input")!)).toMatchObject({ label: "Phone", rule: "adjacent-text" });
    expect(nameByRules(el('<input autocomplete="shipping tel">'))).toMatchObject({ label: "Phone", rule: "autocomplete" });
    expect(nameByRules(el('<input type="email">'))?.label).toBe("Email");
  });

  it("returns null when nothing matches", () => {
    expect(nameByRules(el('<button class="x9f"><svg><path d="M1 1"></path></svg></button>'))).toBeNull();
  });
});

describe("rule helpers", () => {
  it.each([
    ["download-btn", "Download"],
    ["js-share-icon", "Share"],
    ["downloadStatement", "Download statement"],
    ["btn-123", ""],
  ])("wordsFromAttribute(%s) is %s", (input, out) => {
    expect(wordsFromAttribute(input)).toBe(out);
  });

  it.each([
    ["/statements/2026-10.pdf", null, "Statement 2026-10 PDF"],
    ["/messages", null, "Messages"],
    ["/my-account/order-history", null, "Order history"],
    ["/", null, "Home"],
    ["/files/x", "annual_report.csv", "Annual report CSV"],
    ["mailto:help@example.com", null, "Email"],
    ["javascript:void(0)", null, ""],
  ])("nameFromLinkTarget(%s) is %s", (href, download, out) => {
    expect(nameFromLinkTarget(href, download)).toBe(out);
  });

  it("gives the same icon key for paths that differ only in rounding", () => {
    expect(normalizeSvgPath("M10.04  2.01 L3.0 4")).toBe("M10 2 L3 4");
    const a = iconKeyOf(el('<button><svg><path d="M10.04 2.01 L3 4"></path></svg></button>'));
    const b = iconKeyOf(el('<button><svg><path d="M10.02 2.03 L3.01 4"></path></svg></button>'));
    expect(a).toMatch(/^svg:/);
    expect(a).toBe(b);
  });
});

describe("close buttons: the control's own X beats the nearby heading", () => {
  const sizeGuide = (button: string): Element => {
    document.body.innerHTML = `<section role="dialog"><h2>Size guide</h2>${button}</section>`;
    return document.querySelector("button")!;
  };
  const X = '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"></path></svg>';

  it("names a bare svg X in a Size guide panel Close", () => {
    const b = sizeGuide(`<button class="sheet-x">${X}</button>`);
    expect(nameByRules(b)).toEqual({ label: "Close", confidence: "high", rule: "close:svg" });
    expect(iconKeyOf(b)).toBe("xmark");
  });

  it("recognizes Lucide, Heroicons, and <line> X icons", () => {
    const svg = (inner: string): Element => el(`<svg viewBox="0 0 24 24">${inner}</svg>`);
    expect(isXShape(svg('<path d="M18 6 6 18"></path><path d="m6 6 12 12"></path>'))).toBe(true);
    expect(isXShape(svg('<path d="M6 18 18 6M6 6l12 12"></path>'))).toBe(true);
    expect(isXShape(svg('<line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line>'))).toBe(true);
  });

  it("does not take a plus, a chevron, or a curve for an X", () => {
    const svg = (d: string): Element => el(`<svg viewBox="0 0 24 24"><path d="${d}"></path></svg>`);
    expect(isXShape(svg("M12 5v14M5 12h14"))).toBe(false);
    expect(isXShape(svg("M12 5L19 12M5 12L12 5"))).toBe(false); // A caret: the strokes meet at an end, not cross.
    expect(isXShape(svg("M9 18l6-6-6-6"))).toBe(false);
    expect(isXShape(svg("M6 6c4 4 8 8 12 12M18 6L6 18"))).toBe(false);
  });

  it("names a lone X glyph Close, and the scan treats it as unnamed", () => {
    const b = sizeGuide("<button>\u00d7</button>");
    expect(needsName(b)).toBe(true);
    expect(nameByRules(b)?.label).toBe("Close");
    expect(needsName(sizeGuide("<button>\u2715</button>"))).toBe(true);
    expect(needsName(sizeGuide("<button>x 2</button>"))).toBe(false);
  });

  it("reads close and dismiss from the id, class, or name, but not close-account", () => {
    expect(closeSignal(sizeGuide('<button class="btn modal-close"></button>'))).toBe("attr");
    expect(closeSignal(sizeGuide('<button id="btnDismiss"></button>'))).toBe("attr");
    expect(closeSignal(sizeGuide('<button name="close"></button>'))).toBe("attr");
    expect(closeSignal(sizeGuide('<button class="close-account"></button>'))).toBe("");
    expect(closeSignal(sizeGuide('<button class="closed"></button>'))).toBe("");
  });

  it("leaves an X on a list or table row to the model: it usually removes the row", () => {
    document.body.innerHTML = `<ul><li>Jacket <button>${X}</button></li></ul>`;
    const b = document.querySelector("button")!;
    expect(nameByRules(b)).toBeNull();
    expect(iconKeyOf(b)).toBe("xmark");
  });
});
