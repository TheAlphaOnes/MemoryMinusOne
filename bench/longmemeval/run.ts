import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { embed, embedMany } from "ai";
import { cachedEmbedding } from "../embedding-cache.ts";
import { MmoProvider } from "../memorybench/provider.ts";
import { embeddingModel } from "../models.ts";
import { costReport } from "../sarvam.ts";
import { parseChannel } from "../memorybench/provider.ts";
import { bm25Rank, denseRank } from "./baselines.ts";
import { correctIds, downloadLongMemEval, isAbstention, loadLongMemEval, turnCorpus, type LongMemQuestion } from "./dataset.ts";
import { scoreRanking, type QuestionMetrics } from "./metrics.ts";

/**
 * LongMemEval_S retrieval benchmark for Memory Minus One.
 *
 * Each question's haystack goes into its own user, one durable file per user
 * turn, through the library's normal write path (decisions.apply). The
 * question is then searched with each library channel, and with the two flat
 * baselines the paper uses (BM25, and dense retrieval with the same embedding
 * model the library gets), on the same corpus. Scoring is the paper's own code,
 * ported in metrics.ts, against the dataset's answer labels: no judge model.
 *
 *   pnpm bench:longmemeval --download
 *   pnpm bench:longmemeval --questions 20 --run smoke
 *   pnpm bench:longmemeval --channels lexical,bm25
 *
 * Results append to bench/longmemeval/run/<run>/<channel>.jsonl, one line per
 * question, and a rerun skips what is stored, so an interrupted run resumes.
 */

// A library channel is lexical, embedding, or combined; combined:<w> sets
// the lexical weight to w and the embedding weight to 1 - w.
const BASELINES = ["bm25", "dense"] as const;
type Channel = string;
const CHANNELS: Channel[] = ["lexical", "embedding", "combined", "bm25", "dense"];
const isLibrary = (channel: Channel) => !(BASELINES as readonly string[]).includes(channel);
const needsEmbedding = (channel: Channel) => channel === "dense" || (isLibrary(channel) && channel !== "lexical");
const LIMIT = 100;

const flag = (name: string) => process.argv.includes(`--${name}`);
function option(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

type Stored = { questionId: string; type: string; rankings: number[]; ms: number };

function readStored(path: string): Stored[] {
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .flatMap((line) => {
      try {
        return [JSON.parse(line) as Stored];
      } catch {
        return [];
      }
    });
}

/** Embeds every text; an empty one, which the model refuses, gets a zero vector and so never ranks. */
async function embedAll(model: Parameters<typeof embedMany>[0]["model"], texts: string[]): Promise<number[][]> {
  const filled = texts.map((text, index) => ({ text: text.trim(), index })).filter((entry) => entry.text.length > 0);
  const { embeddings } = await embedMany({ model, values: filled.map((entry) => entry.text) });
  const width = embeddings[0]?.length ?? 0;
  const out = texts.map(() => new Array<number>(width).fill(0));
  filled.forEach((entry, position) => {
    out[entry.index] = embeddings[position] as number[];
  });
  return out;
}

const mean = (values: number[]) => (values.length === 0 ? 0 : values.reduce((total, value) => total + value, 0) / values.length);
const f3 = (value: number) => value.toFixed(3);

async function main() {
  if (flag("download")) await downloadLongMemEval();
  const all = await loadLongMemEval();
  const limit = option("questions") ? Number(option("questions")) : all.length;
  const questions = all.slice(0, limit);
  const channels = (option("channels")?.split(",").map((name) => name.trim()) ?? CHANNELS) as Channel[];
  for (const channel of channels) if (isLibrary(channel)) parseChannel(channel);

  const runDir = join(process.cwd(), "bench", "longmemeval", "run", option("run") ?? "full");
  if (flag("clean")) rmSync(runDir, { recursive: true, force: true });
  mkdirSync(runDir, { recursive: true });
  if (!process.env.MMO_DATABASE_URL) process.env.MMO_PGLITE_DIR = join(runDir, "db");

  const usesEmbedding = channels.some(needsEmbedding);
  const embedding = cachedEmbedding(embeddingModel(), join(process.cwd(), "bench", "longmemeval", "data", "embeddings.jsonl"));
  const usesLibrary = channels.some(isLibrary);
  const provider = new MmoProvider();
  if (usesLibrary) await provider.initialize({ embedding });

  const stored = new Map<Channel, Map<string, Stored>>();
  for (const channel of channels) {
    stored.set(channel, new Map(readStored(join(runDir, `${channel}.jsonl`)).map((row) => [row.questionId, row])));
  }

  const started = Date.now();
  let ingestMs = 0;
  for (const [position, question] of questions.entries()) {
    const pending = channels.filter((channel) => !stored.get(channel)?.has(question.question_id));
    if (pending.length === 0) continue;
    const corpus = turnCorpus(question);
    const texts = corpus.map((item) => item.text);
    const indexOf = new Map(corpus.map((_, index) => [`t${index}`, index]));

    if (pending.some(isLibrary) && !(await provider.has(question.question_id))) {
      const t0 = Date.now();
      await provider.ingest(
        [{ sessionId: question.question_id, messages: corpus.map((item, index) => ({ role: "user" as const, content: item.text, diaId: `t${index}` })) }],
        { containerTag: question.question_id },
      );
      ingestMs += Date.now() - t0;
    }

    let vectors: number[][] | null = null;
    for (const channel of pending) {
      const t0 = Date.now();
      let rankings: number[];
      if (channel === "bm25") {
        rankings = bm25Rank(texts, question.question).slice(0, LIMIT);
      } else if (channel === "dense") {
        vectors ??= await embedAll(embedding, texts);
        const query = (await embed({ model: embedding, value: question.question })).embedding;
        rankings = denseRank(vectors, query).slice(0, LIMIT);
      } else {
        const { channel: base, weights } = parseChannel(channel);
        const hits = await provider.search(question.question, { containerTag: question.question_id, limit: LIMIT, channel: base, weights });
        rankings = hits.flatMap((hit) => {
          const index = indexOf.get(hit.fileId);
          return index === undefined ? [] : [index];
        });
      }
      const row: Stored = { questionId: question.question_id, type: question.question_type, rankings, ms: Date.now() - t0 };
      appendFileSync(join(runDir, `${channel}.jsonl`), `${JSON.stringify(row)}\n`);
      stored.get(channel)?.set(question.question_id, row);
    }
    if ((position + 1) % 10 === 0 || position === questions.length - 1) {
      const elapsed = (Date.now() - started) / 1000;
      console.log(
        `${position + 1}/${questions.length} questions, ${elapsed.toFixed(0)}s` +
          (usesEmbedding ? `, embeddings ${embedding.stats.misses} computed / ${embedding.stats.hits} cached` : ""),
      );
    }
  }
  if (usesLibrary) await provider.close();
  const cost = costReport();
  if (cost.rows.length > 0) console.log(`sarvam: ${cost.rows.map((row) => `${row.model} ${row.calls} calls ${row.input} tokens`).join(", ")}; ₹${cost.inr.toFixed(2)}`);

  report(questions, channels, stored, runDir, ingestMs);
}

function report(questions: LongMemQuestion[], channels: Channel[], stored: Map<Channel, Map<string, Stored>>, runDir: string, ingestMs: number) {
  // The paper scores retrieval without the 30 abstention questions: they ask
  // about events that never happened, so there is nothing to retrieve.
  const scored = questions.filter((question) => !isAbstention(question));
  const metrics = new Map<Channel, Array<QuestionMetrics & { type: string; ms: number }>>();
  for (const channel of channels) {
    const rows: Array<QuestionMetrics & { type: string; ms: number }> = [];
    for (const question of scored) {
      const row = stored.get(channel)?.get(question.question_id);
      if (!row) continue;
      const corpus = turnCorpus(question);
      const ids = corpus.map((item) => item.corpusId);
      rows.push({ ...scoreRanking(row.rankings, correctIds(corpus), ids), type: question.question_type, ms: row.ms });
    }
    metrics.set(channel, rows);
  }

  const columns: Array<[string, "session" | "turn", string]> = [
    ["S R_all@5", "session", "recall_all@5"],
    ["S nDCG@5", "session", "ndcg_any@5"],
    ["S R_all@10", "session", "recall_all@10"],
    ["S nDCG@10", "session", "ndcg_any@10"],
    ["T R_all@10", "turn", "recall_all@10"],
    ["T nDCG@10", "turn", "ndcg_any@10"],
    ["T R_all@50", "turn", "recall_all@50"],
    ["S R_any@5", "session", "recall_any@5"],
  ];
  const pad = (cell: string, width = 11) => cell.padEnd(width);
  console.log(`\nLongMemEval_S retrieval, ${scored.length} questions (abstention excluded). S = session level, T = turn level.`);
  console.log(pad("channel") + pad("n", 6) + columns.map(([label]) => pad(label)).join("") + "ms/query");
  const summary: Record<string, Record<string, number>> = {};
  for (const channel of channels) {
    const rows = metrics.get(channel) ?? [];
    const values = columns.map(([, level, name]) => mean(rows.map((row) => row[level][name] ?? 0)));
    summary[channel] = Object.fromEntries(columns.map(([label], index) => [label, values[index] as number]));
    summary[channel].ms = mean(rows.map((row) => row.ms));
    console.log(pad(channel) + pad(String(rows.length), 6) + values.map((value) => pad(f3(value))).join("") + mean(rows.map((row) => row.ms)).toFixed(0));
  }

  const types = [...new Set(scored.map((question) => question.question_type))].sort();
  console.log("\nSession recall_all@10 by question type");
  console.log(pad("channel") + types.map((type) => pad(type.replace("single-session-", "ss-").slice(0, 16), 18)).join(""));
  const byType: Record<string, Record<string, number>> = {};
  for (const channel of channels) {
    const rows = metrics.get(channel) ?? [];
    byType[channel] = Object.fromEntries(
      types.map((type) => [type, mean(rows.filter((row) => row.type === type).map((row) => row.session["recall_all@10"] ?? 0))]),
    );
    console.log(pad(channel) + types.map((type) => pad(f3(byType[channel]?.[type] ?? 0), 18)).join(""));
  }
  if (ingestMs > 0) console.log(`\ningest this run: ${(ingestMs / 1000).toFixed(0)}s`);
  writeFileSync(join(runDir, "summary.json"), `${JSON.stringify({ questions: scored.length, summary, byType }, null, 2)}\n`);
}

await main();
