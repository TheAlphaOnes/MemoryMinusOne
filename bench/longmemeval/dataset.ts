import { createWriteStream, existsSync, mkdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

/**
 * LongMemEval (Wu et al., ICLR 2025), the cleaned release of September 2025.
 * LongMemEval_S: 500 questions, each with its own haystack of about 50 chat
 * sessions (about 115k tokens). https://github.com/xiaowu0162/LongMemEval
 */
export const LONGMEMEVAL_URL =
  "https://huggingface.co/datasets/xiaowu0162/longmemeval-cleaned/resolve/main/longmemeval_s_cleaned.json";
export const LONGMEMEVAL_PATH = join(process.cwd(), "bench", "longmemeval", "data", "longmemeval_s_cleaned.json");

export type LongMemTurn = { role: "user" | "assistant"; content: string; has_answer?: boolean };

export type LongMemQuestion = {
  question_id: string;
  question_type: string;
  question: string;
  question_date: string;
  answer: string;
  answer_session_ids: string[];
  haystack_dates: string[];
  haystack_session_ids: string[];
  haystack_sessions: LongMemTurn[][];
};

export async function downloadLongMemEval(): Promise<void> {
  mkdirSync(dirname(LONGMEMEVAL_PATH), { recursive: true });
  const response = await fetch(LONGMEMEVAL_URL);
  if (!response.ok || !response.body) throw new Error(`download failed: ${response.status}`);
  await pipeline(Readable.fromWeb(response.body as never), createWriteStream(LONGMEMEVAL_PATH));
}

export async function loadLongMemEval(path = LONGMEMEVAL_PATH): Promise<LongMemQuestion[]> {
  if (!existsSync(path)) throw new Error(`${path} is missing; run with --download`);
  return JSON.parse(await readFile(path, "utf8")) as LongMemQuestion[];
}

/** One retrievable item: a user turn, with the id the official scorer uses. */
export type CorpusItem = { corpusId: string; text: string; date: string };

/**
 * The official turn-granularity corpus (src/retrieval/run_retrieval.py,
 * process_item_flat_index): user turns only, id `<session>_<turn number>`,
 * and a turn in an evidence session that does not hold the answer renamed
 * from `answer` to `noans`, so only answer-bearing turns count as correct.
 */
export function turnCorpus(question: LongMemQuestion): CorpusItem[] {
  const items: CorpusItem[] = [];
  question.haystack_sessions.forEach((session, sessionIndex) => {
    const sessionId = question.haystack_session_ids[sessionIndex] as string;
    const date = question.haystack_dates[sessionIndex] as string;
    session.forEach((turn, turnIndex) => {
      if (turn.role !== "user") return;
      const id = `${sessionId}_${turnIndex + 1}`;
      const corpusId = sessionId.includes("answer") && !turn.has_answer ? id.replace("answer", "noans") : id;
      items.push({ corpusId, text: turn.content, date });
    });
  });
  return items;
}

/** The official correct set: every corpus id that still contains "answer". */
export function correctIds(corpus: CorpusItem[]): string[] {
  return [...new Set(corpus.map((item) => item.corpusId).filter((id) => id.includes("answer")))];
}

export const isAbstention = (question: LongMemQuestion) => question.question_id.includes("_abs");
