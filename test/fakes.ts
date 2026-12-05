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

/** A text model that records each prompt it was sent, for asserting what a call told the model. */
export function recordingModel(text: string): { model: LanguageModel; prompts: string[] } {
  const prompts: string[] = [];
  const inner = textModel(text) as Exclude<LanguageModel, string>;
  const model: LanguageModel = {
    ...inner,
    async doGenerate(options: Parameters<typeof inner.doGenerate>[0]) {
      prompts.push(JSON.stringify(options.prompt));
      return inner.doGenerate(options as never);
    },
  } as LanguageModel;
  return { model, prompts };
}

/** A text model whose call fails, the way a provider outage does. */
export function failingModel(): LanguageModel {
  return {
    ...(textModel("") as Exclude<LanguageModel, string>),
    async doGenerate() {
      throw new Error("provider unreachable");
    },
  } as LanguageModel;
}
