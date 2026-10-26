import { defineConfig } from "vitest/config";

// A real server is remote, so every round trip costs a network hop. A single
// store is about ten round trips, and the dreaming test makes twenty calls, so
// it needs minutes rather than seconds. The in-process database needs none of
// that headroom.
const remote = Boolean(process.env.TEST_DATABASE_URL);

export default defineConfig({
  test: {
    environment: "node",
    testTimeout: remote ? 180_000 : 5_000,
    hookTimeout: remote ? 180_000 : 10_000,
    // A remote server is one shared database, and every test resets it by
    // dropping the memory tables, so files cannot run at the same time.
    fileParallelism: !remote,
  },
});
