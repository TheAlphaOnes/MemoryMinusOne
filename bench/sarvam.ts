import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { EmbeddingModel } from "ai";

/**
 * Sarvam Token Factory for the benchmarks: chat for answering and judging,
 * embeddings, and the SystemOne decision endpoint. One key, SARVAM_API_KEY,
 * read from the environment and sent only to api.sarvam.ai.
 *
 * Calls retry on 429, 5xx, and network errors with exponential backoff and
 * jitter, run at a bounded concurrency, time out, and are counted, so a long
 * run reports what it cost.
 */
export const SARVAM_BASE = "https://api.sarvam.ai";

export function sarvamKey(): string {
  const key = process.env.SARVAM_API_KEY;
  if (!key) throw new Error("SARVAM_API_KEY is not set");
  return key;
}

/** INR per 1M tokens: input, cached input, output (sarvam.ai/token-factory/pricing, December 2026). */
export const PRICES: Record<string, { input: number; cached: number; output: number }> = {
  "sarvam-105b": { input: 10, cached: 0.25, output: 25 },
  "deepseekv4.1-flash-1017": { input: 14, cached: 0.25, output: 55 },
  "sarvam-prism": { input: 4, cached: 4, output: 0 },
  "embeddinggemma-2": { input: 2, cached: 2, output: 0 },
};

type Usage = { calls: number; input: number; cached: number; output: number; retries: number };
const usage = new Map<string, Usage>();

export function record(model: string, input: number, cached: number, output: number) {
  const row = usage.get(model) ?? { calls: 0, input: 0, cached: 0, output: 0, retries: 0 };
  row.calls += 1;
  row.input += input;
  row.cached += cached;
  row.output += output;
  usage.set(model, row);
}

export function costReport(): { rows: Array<Usage & { model: string; inr: number }>; inr: number } {
  const rows = [...usage.entries()].map(([model, row]) => {
    const price = PRICES[model] ?? { input: 0, cached: 0, output: 0 };
    const inr = ((row.input - row.cached) * price.input + row.cached * price.cached + row.output * price.output) / 1e6;
    return { model, ...row, inr };
  });
  return { rows, inr: rows.reduce((total, row) => total + row.inr, 0) };
}

/** Runs at most `limit` tasks at once. */
export function limiter(limit: number) {
  let active = 0;
  const queue: Array<() => void> = [];
  return async function run<T>(task: () => Promise<T>): Promise<T> {
    if (active >= limit) await new Promise<void>((resolve) => queue.push(resolve));
    active += 1;
    try {
      return await task();
    } finally {
      active -= 1;
      queue.shift()?.();
    }
  };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

class Retryable extends Error {
  constructor(message: string, readonly waitMs?: number) {
    super(message);
  }
}

/** POST JSON to Sarvam with retries. A 4xx other than 429 is a bug in the request and is thrown at once. */
export async function sarvamPost<T>(path: string, body: unknown, options: { attempts?: number; timeoutMs?: number; model?: string } = {}): Promise<T> {
  const attempts = options.attempts ?? 20;
  let last: unknown;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      const response = await fetch(`${SARVAM_BASE}${path}`, {
        method: "POST",
        headers: { authorization: `Bearer ${sarvamKey()}`, "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(options.timeoutMs ?? 180_000),
      });
      if (response.status === 429 || response.status >= 500) {
        // A rate limit says how long to wait; honour it rather than guessing.
        const after = Number(response.headers.get("retry-after"));
        throw new Retryable(`${response.status} ${(await response.text().catch(() => "")).slice(0, 200)}`, Number.isFinite(after) && after > 0 ? after * 1000 : undefined);
      }
      if (!response.ok) throw new Error(`sarvam ${path} ${response.status}: ${(await response.text().catch(() => "")).slice(0, 400)}`);
      return (await response.json()) as T;
    } catch (error) {
      const retryable = error instanceof Retryable || (error instanceof Error && (error.name === "TimeoutError" || error.name === "TypeError"));
      if (!retryable) throw error;
      last = error;
      if (options.model) {
        const row = usage.get(options.model) ?? { calls: 0, input: 0, cached: 0, output: 0, retries: 0 };
        row.retries += 1;
        usage.set(options.model, row);
      }
      const backoff = Math.min(60_000, 1000 * 2 ** attempt) * (0.5 + Math.random());
      await sleep(error instanceof Retryable && error.waitMs ? Math.max(error.waitMs, 1000) : backoff);
    }
  }
  throw new Error(`sarvam ${path} failed after ${attempts} attempts`, { cause: last });
}

type ChatResponse = {
  choices: Array<{ message: { content: string | null }; finish_reason: string }>;
  usage?: { prompt_tokens: number; completion_tokens: number; prompt_tokens_details?: { cached_tokens?: number } };
};

/** One chat completion, reasoning off unless asked for. Returns the text and records the tokens. */
export async function chat(model: string, prompt: string, options: { maxTokens?: number; reasoning?: "none" | "low" | "medium" | "high" } = {}): Promise<string> {
  const reasoning = options.reasoning ?? "none";
  const response = await sarvamPost<ChatResponse>(
    "/v2/chat/completions",
    {
      model,
      messages: [{ role: "user", content: prompt }],
      temperature: 0,
      // Reasoning tokens count against max_tokens, so leave room for them.
      max_tokens: (options.maxTokens ?? 512) + (reasoning === "none" ? 0 : 4096),
      reasoning_effort: reasoning,
    },
    { model },
  );
  const used = response.usage;
  record(model, used?.prompt_tokens ?? 0, used?.prompt_tokens_details?.cached_tokens ?? 0, used?.completion_tokens ?? 0);
  return (response.choices[0]?.message.content ?? "").trim();
}

/** Sarvam's EmbeddingGemma 2 through the AI SDK, so the library can use it as its embedding model. */
export function sarvamEmbedding(): EmbeddingModel {
  const provider = createOpenAICompatible({
    name: "sarvam",
    baseURL: `${SARVAM_BASE}/v2`,
    apiKey: sarvamKey(),
    fetch: async (input, init) => {
      // Route through sarvamPost's retry policy by retrying here on 429 and 5xx.
      for (let attempt = 0; ; attempt += 1) {
        const response = await fetch(input, { ...init, signal: AbortSignal.timeout(180_000) });
        if ((response.status === 429 || response.status >= 500) && attempt < 8) {
          await sleep(Math.min(60_000, 1000 * 2 ** attempt) * (0.5 + Math.random()));
          continue;
        }
        if (response.ok) {
          const body = (await response.clone().json().catch(() => null)) as { usage?: { prompt_tokens?: number } } | null;
          record("embeddinggemma-2", body?.usage?.prompt_tokens ?? 0, 0, 0);
        }
        return response;
      }
    },
  });
  return provider.embeddingModel("embeddinggemma-2");
}
