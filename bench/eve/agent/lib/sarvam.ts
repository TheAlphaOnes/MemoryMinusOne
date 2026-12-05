import { createOpenAICompatible } from "@ai-sdk/openai-compatible";

/**
 * Sarvam's Token Factory through the OpenAI-compatible provider. The fetch
 * adds what the provider cannot express: reasoning_effort for the chat model
 * (lowercase "none" turns reasoning off), and patience with rate limits.
 */
export function sarvam() {
  const apiKey = process.env.SARVAM_API_KEY;
  if (!apiKey) throw new Error("SARVAM_API_KEY is not set");
  const reasoning = process.env.MMO_READER_REASONING ?? "none";
  return createOpenAICompatible({
    name: "sarvam",
    baseURL: "https://api.sarvam.ai/v2",
    apiKey,
    fetch: async (input, init) => {
      let body = init?.body;
      if (typeof body === "string" && String(input).endsWith("/chat/completions")) {
        body = JSON.stringify({ ...JSON.parse(body), reasoning_effort: reasoning });
        if (process.env.MMO_DEBUG_PROMPT) console.error(`PROMPT ${body}`);
      }
      for (let attempt = 0; ; attempt += 1) {
        const response = await fetch(input, { ...init, body, signal: AbortSignal.timeout(180_000) });
        if ((response.status !== 429 && response.status < 500) || attempt >= 12) return response;
        const after = Number(response.headers.get("retry-after"));
        const wait = after > 0 ? after * 1000 : Math.min(30_000, 1000 * 2 ** attempt) * (0.5 + Math.random());
        await new Promise((resolve) => setTimeout(resolve, wait));
      }
    },
  });
}
