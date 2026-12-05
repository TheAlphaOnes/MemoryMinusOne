import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { createMemory } from "memory-minus-one";
import { sarvam } from "./sarvam";

/**
 * The memory the benchmark agent reads: the Postgres database a LoCoMo run
 * ingested, one memory user per conversation. Embeddings were computed by
 * that run with the same model, so a search only embeds its query.
 */
let memory: ReturnType<typeof createMemory> | undefined;

export function benchMemory() {
  if (memory) return memory;
  const url = process.env.MMO_DATABASE_URL;
  if (!url) throw new Error("MMO_DATABASE_URL is not set");
  const db = drizzle(postgres(url, { max: 4 }));
  memory = createMemory({ db, models: { embedding: sarvam().textEmbeddingModel("embeddinggemma-2") } });
  return memory;
}

/**
 * Which memory user this turn belongs to. A real application knows the user
 * from authentication; the benchmark has no login, so the eval names the
 * conversation in a first line, "[memory user: conv-26]", and this reads it.
 * The model never chooses the user: tools are bound before it runs.
 */
export function userFromInput(input: unknown): string | null {
  const text = JSON.stringify(input ?? "");
  return /\[memory user: ([A-Za-z0-9_-]+)\]/.exec(text)?.[1] ?? null;
}

/** The text the user typed this turn, without the memory-user line. */
export function questionFromInput(input: unknown): string {
  const parts: string[] = [];
  const visit = (value: unknown): void => {
    if (typeof value === "string") return;
    if (Array.isArray(value)) return value.forEach(visit);
    if (value && typeof value === "object") {
      const record = value as Record<string, unknown>;
      if (record.role && record.role !== "user") return;
      if (record.type === "text" && typeof record.text === "string") return void parts.push(record.text);
      if (typeof record.content === "string") return void parts.push(record.content);
      visit(record.content ?? record.parts);
    }
  };
  visit(input);
  return parts.join("\n").replace(/\[memory user: [^\]]+\]/g, "").trim();
}
