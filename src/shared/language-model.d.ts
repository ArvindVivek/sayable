// Minimal types for Chrome's built-in Prompt API (Gemini Nano). Only what Sayable calls.

interface SayableLMExpected {
  type: "text" | "image" | "audio";
  languages?: string[];
}

interface SayableLMOptions {
  expectedInputs?: SayableLMExpected[];
  expectedOutputs?: SayableLMExpected[];
}

interface SayableLMCreateOptions extends SayableLMOptions {
  initialPrompts?: Array<{ role: "system" | "user" | "assistant"; content: string }>;
  monitor?: (m: EventTarget) => void;
}

interface SayableLMSession {
  prompt(
    input: string | Array<{ role: "user"; content: Array<{ type: "text" | "image"; value: string | Blob }> }>,
    options?: { responseConstraint?: object },
  ): Promise<string>;
  destroy(): void;
}

interface SayableLanguageModel {
  availability(options?: SayableLMOptions): Promise<"available" | "downloadable" | "downloading" | "unavailable">;
  create(options?: SayableLMCreateOptions): Promise<SayableLMSession>;
}

declare var LanguageModel: SayableLanguageModel;

/** Replaced at build time with the App Check debug token from .env.local, or "". */
declare const __APPCHECK_DEBUG_TOKEN__: string;
