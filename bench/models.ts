import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { EmbeddingModel } from "ai";
import { layaDecisionModel } from "../src/index.ts";

/**
 * Ollama serves an OpenAI-compatible API on /v1, which is enough for the
 * embedding channel. The decision model is not reachable this way: it has no
 * decoder, so it is called through the systemone endpoint instead.
 */
const baseUrl = process.env.OLLAMA_BASE_URL ?? "http://127.0.0.1:11434";

export const ollama = createOpenAICompatible({
  name: "ollama",
  baseURL: `${baseUrl}/v1`,
});

export const embeddingModel: EmbeddingModel = ollama.embeddingModel(
  process.env.OLLAMA_EMBED_MODEL ?? "embeddinggemma-2:270m",
);

export const decisionModel = process.env.OLLAMA_DECISION_MODEL ?? layaDecisionModel;

export const systemOneBaseUrl = baseUrl;
