// Step 2 icon dictionary. Icon names from Font Awesome, Material Icons/Symbols, Bootstrap Icons,
// Lucide, Feather, Ionicons, and Glyphicons share most words, so one normalized table covers them.
// Keys are normalized: lower case, "_" turned into "-", library prefixes and style suffixes removed.

const ICONS: Record<string, string> = {
  // Delete and close
  trash: "Delete", "trash-can": "Delete", "trash-2": "Delete", delete: "Delete", "delete-outline": "Delete",
  "delete-forever": "Delete", bin: "Delete", remove: "Remove",
  xmark: "Close", times: "Close", close: "Close", x: "Close", "x-lg": "Close", "x-circle": "Close", cancel: "Cancel",
  // Files
  download: "Download", "file-download": "Download", "file-arrow-down": "Download", "cloud-download": "Download",
  "cloud-arrow-down": "Download", "arrow-down-to-line": "Download",
  upload: "Upload", "file-upload": "Upload", "file-arrow-up": "Upload", "cloud-upload": "Upload", "cloud-arrow-up": "Upload",
  print: "Print", printer: "Print", "file-pdf": "PDF", "picture-as-pdf": "PDF", attach: "Attach file",
  "attach-file": "Attach file", paperclip: "Attach file", save: "Save", "floppy-disk": "Save", copy: "Copy",
  "content-copy": "Copy", clipboard: "Copy", paste: "Paste", "content-paste": "Paste",
  // Search and filter
  search: "Search", "magnifying-glass": "Search", "search-outline": "Search", filter: "Filter", "filter-list": "Filter",
  funnel: "Filter", sliders: "Filter", sort: "Sort", "arrow-down-wide-short": "Sort",
  // Menus
  bars: "Menu", menu: "Menu", hamburger: "Menu", list: "Menu", ellipsis: "More options", "ellipsis-vertical": "More options",
  "ellipsis-h": "More options", "ellipsis-v": "More options", "more-vert": "More options", "more-horiz": "More options",
  "more-vertical": "More options", "more-horizontal": "More options", "three-dots": "More options",
  "three-dots-vertical": "More options", kebab: "More options",
  // Settings and account
  gear: "Settings", cog: "Settings", settings: "Settings", "gear-fill": "Settings", tune: "Settings",
  user: "Account", "circle-user": "Account", "account-circle": "Account", person: "Account", "person-circle": "Account",
  profile: "Account", "user-circle": "Account",
  "right-from-bracket": "Sign out", "sign-out": "Sign out", "sign-out-alt": "Sign out", logout: "Sign out",
  "log-out": "Sign out", "box-arrow-right": "Sign out", "right-to-bracket": "Sign in", "sign-in": "Sign in",
  login: "Sign in", "log-in": "Sign in", lock: "Lock", unlock: "Unlock", key: "Password",
  // Communication
  bell: "Notifications", notifications: "Notifications", "notifications-none": "Notifications",
  envelope: "Email", mail: "Email", email: "Email", inbox: "Inbox", message: "Messages", chat: "Chat",
  comment: "Comments", comments: "Comments", phone: "Call", call: "Call", send: "Send", "paper-plane": "Send",
  // Social actions
  share: "Share", "share-nodes": "Share", "share-2": "Share", "ios-share": "Share", heart: "Like",
  favorite: "Favorite", "favorite-border": "Favorite", star: "Favorite", bookmark: "Bookmark", "thumbs-up": "Like",
  "thumb-up": "Like", "thumbs-down": "Dislike", "thumb-down": "Dislike", flag: "Report",
  // Commerce
  "cart-shopping": "Cart", "shopping-cart": "Cart", cart: "Cart", "shopping-bag": "Bag", bag: "Bag", basket: "Basket",
  "add-shopping-cart": "Add to cart", "cart-plus": "Add to cart", "credit-card": "Payment", wallet: "Wallet",
  // Editing
  pen: "Edit", pencil: "Edit", "pen-to-square": "Edit", edit: "Edit", "edit-2": "Edit", "pencil-square": "Edit",
  plus: "Add", add: "Add", "circle-plus": "Add", "add-circle": "Add", "plus-lg": "Add", minus: "Remove",
  "circle-minus": "Remove", check: "Done", done: "Done", "check-lg": "Done", undo: "Undo", redo: "Redo",
  refresh: "Refresh", "arrows-rotate": "Refresh", "rotate-right": "Refresh", "refresh-cw": "Refresh", sync: "Refresh",
  // Navigation
  "chevron-left": "Previous", "angle-left": "Previous", "arrow-left": "Back", "arrow-back": "Back",
  "arrow-back-ios": "Back", "navigate-before": "Previous", "caret-left": "Previous",
  "chevron-right": "Next", "angle-right": "Next", "arrow-right": "Next", "arrow-forward": "Next",
  "arrow-forward-ios": "Next", "navigate-next": "Next", "caret-right": "Next",
  "chevron-up": "Collapse", "expand-less": "Collapse", "chevron-down": "Expand", "expand-more": "Expand",
  "arrow-up": "Move up", "arrow-down": "Move down", house: "Home", home: "Home", "house-door": "Home",
  "external-link": "Open in new tab", "open-in-new": "Open in new tab", "arrow-up-right-from-square": "Open in new tab",
  // Media
  play: "Play", "play-arrow": "Play", pause: "Pause", stop: "Stop", "volume-high": "Mute", "volume-up": "Mute",
  "volume-xmark": "Unmute", "volume-off": "Unmute", mute: "Mute", expand: "Full screen", fullscreen: "Full screen",
  maximize: "Full screen", compress: "Exit full screen", "fullscreen-exit": "Exit full screen", camera: "Camera",
  image: "Image", microphone: "Microphone", mic: "Microphone", forward: "Skip forward", backward: "Skip back",
  // Info
  "circle-question": "Help", "question-circle": "Help", help: "Help", "help-outline": "Help", "help-circle": "Help",
  question: "Help", "circle-info": "Info", "info-circle": "Info", info: "Info", "info-outline": "Info",
  calendar: "Calendar", "calendar-days": "Calendar", "calendar-today": "Calendar", clock: "Time", "location-dot": "Location",
  "map-marker": "Location", "location-on": "Location", "map-pin": "Location", map: "Map", globe: "Language",
  language: "Language", eye: "Show", visibility: "Show", "eye-slash": "Hide", "visibility-off": "Hide",
  sun: "Light mode", moon: "Dark mode", "dark-mode": "Dark mode", "light-mode": "Light mode", grid: "Grid view",
  "grid-view": "Grid view", "view-list": "List view",
};

/** Brand icons: "Share on X" inside a share group, or else just the brand name. */
const BRANDS: Record<string, string> = {
  "x-twitter": "X", twitter: "X", facebook: "Facebook", "facebook-f": "Facebook", linkedin: "LinkedIn",
  "linkedin-in": "LinkedIn", instagram: "Instagram", youtube: "YouTube", github: "GitHub", pinterest: "Pinterest",
  tiktok: "TikTok", whatsapp: "WhatsApp", reddit: "Reddit", threads: "Threads", mastodon: "Mastodon", bluesky: "Bluesky",
};

/** Style words that are not icon names: "fa-solid", "outlined", "fill", and so on. */
const STYLE_WORDS = new Set([
  "solid", "regular", "light", "thin", "duotone", "brands", "sharp", "fw", "lg", "sm", "xs", "xl", "2x", "3x", "spin",
  "outlined", "rounded", "two-tone", "round", "fill", "icon", "icons",
]);

/** Lower case, "_" to "-", and drop a style suffix ("-outline", "-fill", "-alt") unless the full name is known. */
export function normalizeIconName(raw: string): string {
  const key = raw.trim().toLowerCase().replace(/_/g, "-");
  if (ICONS[key] || BRANDS[key]) return key;
  return key.replace(/-(outline|outlined|fill|filled|sharp|rounded|round|alt|o)$/, "");
}

export interface IconMatch {
  label: string;
  /** The normalized key, used for the cache and the prompt. */
  key: string;
  brand: boolean;
}

/** Looks up one icon name (already stripped of its library prefix). */
export function lookupIcon(name: string, inShareGroup = false): IconMatch | null {
  const key = normalizeIconName(name);
  if (!key || STYLE_WORDS.has(key)) return null;
  const brand = BRANDS[key];
  if (brand) return { label: inShareGroup ? `Share on ${brand}` : brand, key, brand: true };
  const plain = ICONS[key];
  return plain ? { label: plain, key, brand: false } : null;
}

const CLASS_PREFIXES = ["fa-", "bi-", "lucide-", "feather-", "glyphicon-", "icon-", "ion-", "mdi-", "ti-"];

/** Pulls candidate icon names out of a class list, for example "fa-solid fa-gear" gives ["gear"]. */
export function iconNamesFromClasses(classList: Iterable<string>): string[] {
  const out: string[] = [];
  for (const cls of classList) {
    const lower = cls.toLowerCase();
    for (const prefix of CLASS_PREFIXES) {
      if (lower.startsWith(prefix) && lower.length > prefix.length) {
        const name = lower.slice(prefix.length);
        if (!STYLE_WORDS.has(name)) out.push(name);
      }
    }
  }
  return out;
}

export function isMaterialIconElement(el: Element): boolean {
  const cls = el.getAttribute("class") ?? "";
  return /(^|\s)(material-icons[\w-]*|material-symbols-[\w-]+|mat-icon)(\s|$)/.test(cls) || el.tagName === "MAT-ICON";
}

export const ICON_DICTIONARY_SIZE = Object.keys(ICONS).length + Object.keys(BRANDS).length;
