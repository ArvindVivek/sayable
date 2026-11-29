// The published Remote Config template (remoteconfig.template.json) matches the in-code defaults key for key.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { RC_DEFAULTS } from "../src/shared/contracts";

const template = JSON.parse(readFileSync(join(__dirname, "..", "remoteconfig.template.json"), "utf8")) as {
  parameters: Record<string, { defaultValue: { value: string }; valueType: string }>;
};

describe("Remote Config template", () => {
  it("has exactly the RC_DEFAULTS keys", () => {
    expect(Object.keys(template.parameters).sort()).toEqual(Object.keys(RC_DEFAULTS).sort());
  });

  it("publishes the same value and type as each in-code default", () => {
    for (const [key, def] of Object.entries(RC_DEFAULTS)) {
      const p = template.parameters[key]!;
      const expected = Array.isArray(def) ? JSON.stringify(def) : String(def);
      expect(p.defaultValue.value, key).toBe(expected);
      const type = Array.isArray(def) ? "JSON" : typeof def === "boolean" ? "BOOLEAN" : typeof def === "number" ? "NUMBER" : "STRING";
      expect(p.valueType, key).toBe(type);
    }
  });
});
