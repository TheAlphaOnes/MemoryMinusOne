import { embed, embedMany, generateText, type EmbeddingModel, type LanguageModel } from "ai";
import { MemoryError } from "./errors.js";
import { readJson } from "./utilities/index.js";

export type { EmbeddingModel, LanguageModel };

/**
 * Ask for JSON and return it unparsed into any shape. A reply that holds no
 * JSON fails with the caller's code, so a bad recap reads as invalid_recap and
 * not as a bad ticket. A failed model call is not caught: a network error is
 * not a malformed answer.
 */
export async function askJson(
  model: LanguageModel,
  prompt: string,
  code: "invalid_ticket" | "invalid_dream" | "invalid_recap" | "invalid_profile",
): Promise<unknown> {
  const result = await generateText({ model, prompt });
  try {
    return readJson(result.text);
  } catch {
    throw new MemoryError(code, "model did not return json");
  }
}

export function embeddingModelId(model: EmbeddingModel): string {
  return typeof model === "string" ? model : model.modelId;
}

export async function embedQuery(model: EmbeddingModel, value: string): Promise<{ modelId: string; vector: number[] }> {
  const result = await embed({ model, value });
  return { modelId: embeddingModelId(model), vector: result.embedding };
}

export async function embedValues(
  model: EmbeddingModel,
  values: string[],
): Promise<{ modelId: string; vectors: number[][] }> {
  if (values.length === 0) return { modelId: embeddingModelId(model), vectors: [] };
  const result = await embedMany({ model, values });
  return { modelId: embeddingModelId(model), vectors: result.embeddings };
}
