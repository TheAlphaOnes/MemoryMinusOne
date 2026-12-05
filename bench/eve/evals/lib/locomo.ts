import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

export type Question = { id: string; userId: string; category: string; question: string; gold: string };

const categories: Record<number, string> = { 1: "multi-hop", 2: "temporal", 3: "open-domain", 4: "single-hop" };

/**
 * LoCoMo questions in categories 1 to 4, the published headline. With
 * MMO_EVE_QUESTIONS set, a fixed sample of that size: questions are ordered by
 * a hash of their id, so every run and every mode gets the same sample.
 */
export function locomoQuestions(): Question[] {
  const path = resolve(process.env.MMO_LOCOMO ?? "../locomo/data/locomo10.json");
  const data = JSON.parse(readFileSync(path, "utf8")) as Array<{
    sample_id: string;
    qa: Array<{ question: string; answer?: unknown; category: number }>;
  }>;
  const all = data.flatMap((conversation) =>
    conversation.qa.flatMap((qa, index) =>
      categories[qa.category]
        ? [
            {
              id: `${conversation.sample_id}-q${index}`,
              userId: conversation.sample_id,
              category: categories[qa.category] as string,
              question: qa.question,
              gold: String(qa.answer ?? ""),
            },
          ]
        : [],
    ),
  );
  const size = Number(process.env.MMO_EVE_QUESTIONS ?? all.length);
  const hash = (id: string) => createHash("sha1").update(id).digest("hex");
  return [...all].sort((left, right) => hash(left.id).localeCompare(hash(right.id))).slice(0, size);
}

export function answered(file: string): Set<string> {
  if (!existsSync(file)) return new Set();
  return new Set(
    readFileSync(file, "utf8")
      .split("\n")
      .filter((line) => line.trim().length > 0)
      .map((line) => (JSON.parse(line) as { id: string }).id),
  );
}
