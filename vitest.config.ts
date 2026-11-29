import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    // Tests always use the example config (null), so they never need a Firebase project or keys.
    alias: { "#firebase-config": fileURLToPath(new URL("./src/offscreen/firebase-config.example.ts", import.meta.url)) },
  },
  test: {
    environment: "jsdom",
    include: ["tests/**/*.test.ts"],
  },
});
