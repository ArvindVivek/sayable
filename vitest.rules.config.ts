import { defineConfig } from "vitest/config";

// Firestore rules tests. They need the emulator, so `npm run test:rules` starts it around this run.
export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/rules/**/*.rules.ts"],
    testTimeout: 15_000,
  },
});
