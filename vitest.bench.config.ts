import { defineConfig } from "vitest/config";

// The benchmark needs a live Ollama server, so it is kept out of the default
// suite and run with `pnpm bench`.
export default defineConfig({
  test: {
    environment: "node",
    include: ["bench/**/*.bench.ts"],
    testTimeout: 600_000,
    hookTimeout: 600_000,
  },
});
