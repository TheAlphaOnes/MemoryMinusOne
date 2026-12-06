import { defineAgent } from "eve";
import { sarvam } from "./lib/sarvam";

export default defineAgent({
  defaultTools: false,
  model: sarvam().chatModel(process.env.MMO_READER ?? "sarvam-105b"),
  modelContextWindowTokens: 128_000,
  build: {
    externalDependencies: ["memory-minus-one", "drizzle-orm", "postgres", "@ai-sdk/openai-compatible"],
  },
});
