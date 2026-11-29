// offscreen.ts registers its chrome.runtime listener when it loads. On the plain demo page used by the live
// Nano eval there is no `chrome.runtime`, so this gives it an inert one. Imported first, before offscreen.ts.
const g = globalThis as unknown as { chrome?: { runtime?: unknown } };
g.chrome ??= {};
g.chrome.runtime ??= {
  id: "sayable-nano-eval",
  getURL: (p: string) => `chrome-extension://sayable-nano-eval/${p}`,
  onMessage: { addListener: () => undefined },
};

export {};
