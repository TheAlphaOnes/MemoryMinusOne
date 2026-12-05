import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import type { EmbeddingModel } from "ai";

/**
 * An embedding model that remembers every vector it has produced, on disk.
 *
 * Benchmarks embed the same text many times: LongMemEval's 500 haystacks
 * share most of their sessions, and a resumed run repeats what it already
 * did. The library caches vectors per user and revision, which is right for
 * an application and useless across 500 separate users. This wrapper keys on
 * the text itself, so each distinct text reaches the model once.
 *
 * The cache is an append-only JSON-lines file: { h: sha1(model + text), v: base64 Float32 }.
 */
export function cachedEmbedding(base: EmbeddingModel, path: string): EmbeddingModel & { stats: { hits: number; misses: number } } {
  if (typeof base === "string") throw new Error("cachedEmbedding needs a model object, not an id");
  mkdirSync(dirname(path), { recursive: true });
  const memory = new Map<string, number[]>();
  if (existsSync(path)) {
    for (const line of readFileSync(path, "utf8").split("\n")) {
      if (line.length === 0) continue;
      try {
        const row = JSON.parse(line) as { h: string; v: string };
        const bytes = Buffer.from(row.v, "base64");
        memory.set(row.h, Array.from(new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4)));
      } catch {
        // A line cut short by an interrupted run is skipped; its text is embedded again.
      }
    }
  }
  const key = (text: string) => createHash("sha1").update(`${base.modelId}\u0000${text}`).digest("hex");
  const stats = { hits: 0, misses: 0 };

  // The AI SDK's EmbeddingModel is a union of specification versions; this
  // wrapper only relies on doEmbed taking { values } and returning embeddings.
  type Call = { values: string[] } & Record<string, unknown>;
  type Embedder = { modelId: string; doEmbed(options: Call): Promise<{ embeddings: number[][] }> };
  const inner = base as unknown as Embedder;
  const wrapped = Object.create(base) as Embedder & { stats: typeof stats };
  wrapped.stats = stats;
  wrapped.doEmbed = async (options: Call) => {
    const keys = options.values.map(key);
    const missing = [...new Set(keys.filter((k) => !memory.has(k)))];
    stats.hits += keys.length - missing.length;
    stats.misses += missing.length;
    if (missing.length > 0) {
      const texts = missing.map((k) => options.values[keys.indexOf(k)] as string);
      const result = await inner.doEmbed({ ...options, values: texts });
      const lines: string[] = [];
      result.embeddings.forEach((vector, index) => {
        const k = missing[index] as string;
        memory.set(k, vector);
        lines.push(JSON.stringify({ h: k, v: Buffer.from(new Float32Array(vector).buffer).toString("base64") }));
      });
      appendFileSync(path, `${lines.join("\n")}\n`);
    }
    return { embeddings: keys.map((k) => memory.get(k) as number[]), warnings: [] };
  };
  return wrapped as unknown as EmbeddingModel & { stats: typeof stats };
}
