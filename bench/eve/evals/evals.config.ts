import { defineEvalConfig } from "eve/evals";

export default defineEvalConfig({
  timeoutMs: 300_000,
  maxConcurrency: Number(process.env.MMO_EVE_CONCURRENCY ?? 3),
});
