import { describe, expect, it } from "vitest";
import {
  ICON_DICTIONARY_SIZE,
  iconNamesFromClasses,
  isMaterialIconElement,
  lookupIcon,
  normalizeIconName,
} from "../src/rules/icon-dictionary";

describe("icon dictionary", () => {
  it("has about 120 or more entries, as the spec asks", () => {
    expect(ICON_DICTIONARY_SIZE).toBeGreaterThanOrEqual(120);
  });

  it.each([
    ["trash", "Delete"],
    ["trash-can", "Delete"],
    ["file-arrow-down", "Download"],
    ["magnifying-glass", "Search"],
    ["bars", "Menu"],
    ["xmark", "Close"],
    ["gear", "Settings"],
    ["cog", "Settings"],
    ["print", "Print"],
    ["share-nodes", "Share"],
    ["heart", "Like"],
    ["circle-user", "Account"],
    ["bell", "Notifications"],
    ["cart-shopping", "Cart"],
    ["envelope", "Email"],
    ["pen-to-square", "Edit"],
    ["plus", "Add"],
    ["minus", "Remove"],
    ["chevron-left", "Previous"],
    ["chevron-right", "Next"],
    ["ellipsis-vertical", "More options"],
    ["filter", "Filter"],
    ["house", "Home"],
    ["right-from-bracket", "Sign out"],
    ["circle-question", "Help"],
    ["circle-info", "Info"],
    ["copy", "Copy"],
    ["play", "Play"],
    ["pause", "Pause"],
    ["file-pdf", "PDF"],
  ])("Font Awesome %s is %s", (name, label) => {
    expect(lookupIcon(name)?.label).toBe(label);
  });

  it.each([
    ["more_vert", "More options"],
    ["arrow_back", "Back"],
    ["file_download", "Download"],
    ["delete", "Delete"],
    ["menu", "Menu"],
    ["close", "Close"],
    ["search", "Search"],
    ["settings", "Settings"],
  ])("Material ligature %s is %s", (name, label) => {
    expect(lookupIcon(name)?.label).toBe(label);
  });

  it("strips style suffixes but keeps names that include them", () => {
    expect(normalizeIconName("favorite_border")).toBe("favorite-border");
    expect(normalizeIconName("bell-outline")).toBe("bell");
    expect(normalizeIconName("Print_Filled")).toBe("print");
    expect(lookupIcon("help-outline")?.label).toBe("Help");
  });

  it("names brand icons, with 'Share on' inside a share group", () => {
    expect(lookupIcon("x-twitter")?.label).toBe("X");
    expect(lookupIcon("linkedin", true)?.label).toBe("Share on LinkedIn");
    expect(lookupIcon("facebook")?.brand).toBe(true);
  });

  it("returns null for unknown names and style words", () => {
    expect(lookupIcon("squiggle-42")).toBeNull();
    expect(lookupIcon("solid")).toBeNull();
    expect(lookupIcon("")).toBeNull();
  });

  it("pulls icon names out of class lists for each library", () => {
    expect(iconNamesFromClasses(["fa-solid", "fa-gear", "fa-fw"])).toEqual(["gear"]);
    expect(iconNamesFromClasses(["bi", "bi-trash"])).toEqual(["trash"]);
    expect(iconNamesFromClasses(["lucide", "lucide-download"])).toEqual(["download"]);
    expect(iconNamesFromClasses(["feather-x"])).toEqual(["x"]);
    expect(iconNamesFromClasses(["glyphicon", "glyphicon-print"])).toEqual(["print"]);
  });

  it("detects Material icon elements", () => {
    const span = document.createElement("span");
    span.className = "material-symbols-outlined";
    expect(isMaterialIconElement(span)).toBe(true);
    span.className = "material-icons";
    expect(isMaterialIconElement(span)).toBe(true);
    span.className = "icon";
    expect(isMaterialIconElement(span)).toBe(false);
  });
});
