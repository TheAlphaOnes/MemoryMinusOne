import { defineConfig } from "vitest/config";

// A real server is remote, so every round trip costs a network hop. A single
// store is about ten round trips, and the dreaming test makes twenty calls, so
// it needs minutes rather than seconds. In-process is fast when the machine is
// idle, but this one is shared with other builds, so it keeps headroom too.
const remote = Boolean(process.env.TEST_DATABASE_URL);

export default defineConfig({
  test: {
    environment: "node",
    // The benchmark needs a live Ollama server. Run it with `pnpm bench`.
    exclude: ["bench/**", "**/node_modules/**"],
    testTimeout: remote ? 180_000 : 30_000,
    hookTimeout: remote ? 180_000 : 30_000,
    // A remote server is one shared database, and every test resets it by
    // dropping the memory tables, so files cannot run at the same time.
    fileParallelism: !remote,
  },
});
