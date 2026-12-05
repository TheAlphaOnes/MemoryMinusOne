import type { EmbeddingModel, LanguageModel } from "ai";

export function textModel(text: string): LanguageModel {
  return {
    specificationVersion: "v3",
    provider: "fake",
    modelId: "fake-text",
    supportedUrls: {},
    async doGenerate() {
      return {
        content: [{ type: "text", text }],
        finishReason: { unified: "stop", raw: "stop" },
        usage: {
          inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
          outputTokens: { total: 1, text: 1, reasoning: 0 },
        },
        warnings: [],
      };
    },
    async doStream() {
      throw new Error("not used");
    },
  };
}

export function vectorModel(): EmbeddingModel {
  return {
    specificationVersion: "v3",
    provider: "fake",
    modelId: "fake-embed",
    maxEmbeddingsPerCall: 64,
    supportsParallelCalls: true,
    async doEmbed({ values }) {
      return {
        embeddings: values.map((value) => {
          const text = value.toLowerCase();
          if (text.includes("pasta") || text.includes("noodle") || text.includes("dining") || text.includes("takeout")) {
            return [1, 0];
          }
          return [0, 1];
        }),
        warnings: [],
      };
    },
  };
}
