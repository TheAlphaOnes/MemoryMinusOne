import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { embed, embedMany } from "ai";
import { cachedEmbedding } from "../embedding-cache.ts";
import { MmoProvider, parseChannel } from "../memorybench/provider.ts";
import { embeddingModel } from "../models.ts";
import { costReport } from "../sarvam.ts";
import { denseRank, prepareBm25 } from "./baselines.ts";
import { isAbstention, loadLongMemEval, type LongMemQuestion } from "./dataset.ts";
import { scoreRanking } from "./metrics.ts";

/**
 * LongMemEval_S as one real user: every unique chat session from all 500
 * haystacks goes into a single user's memory, and every question searches
 * all of it. The standard protocol gives each question its own ~50 sessions;
 * this gives every question the same ~19k sessions, so it measures what a
 * heavy user's memory does at scale: retrieval among far more distractors,
 * and the latency of searching that much.
 *
 * Scored with the paper's metrics over the shared corpus. A question's correct
 * turns are the answer-bearing turns of its own evidence sessions.
 *
 *   pnpm exec tsx bench/longmemeval/one-user.ts --channels lexical,embedding,combined,bm25,dense
 */

const USER = "lme-one-user";
const LIMIT = 100;

const option = (name: string) => {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
};

type Item = { corpusId: string; text: string; sessionId: string };

/** Every unique session's user turns once, with the official ids. */
function globalCorpus(questions: LongMemQuestion[]): Item[] {
  const seen = new Set<string>();
  const items: Item[] = [];
  for (const question of questions) {
    question.haystack_sessions.forEach((session, s) => {
      const sessionId = question.haystack_session_ids[s] as string;
      if (seen.has(sessionId)) return;
      seen.add(sessionId);
      session.forEach((turn, t) => {
        if (turn.role !== "user") return;
        const id = `${sessionId}_${t + 1}`;
        items.push({ corpusId: sessionId.includes("answer") && !turn.has_answer ? id.replace("answer", "noans") : id, text: turn.content, sessionId });
      });
    });
  }
  return items;
}

const mean = (values: number[]) => (values.length === 0 ? 0 : values.reduce((total, value) => total + value, 0) / values.length);
const percentile = (values: number[], p: number) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] ?? 0;
};

async function main() {
  const questions = await loadLongMemEval();
  const corpus = globalCorpus(questions);
  const ids = corpus.map((item) => item.corpusId);
  const channels = option("channels")?.split(",") ?? ["lexical", "embedding", "combined", "bm25", "dense"];
  const runDir = join(process.cwd(), "bench", "longmemeval", "run", option("run") ?? "one-user");
  mkdirSync(runDir, { recursive: true });
  console.log(`one user, ${corpus.length} memories from ${new Set(corpus.map((item) => item.sessionId)).size} sessions`);

  const embedding = cachedEmbedding(embeddingModel(), join(process.cwd(), "bench", "longmemeval", "data", "embeddings.jsonl"));
  const provider = new MmoProvider();
  await provider.initialize({ embedding });

  // Ingest in chunks so progress shows and an interrupted run resumes: a
  // memory already stored is skipped by the provider.
  const stored = (await provider.count(USER));
  const started = Date.now();
  for (let start = stored; start < corpus.length; start += 1000) {
    const chunk = corpus.slice(start, start + 1000);
    await provider.ingest(
      [{ sessionId: "all", messages: chunk.map((item, offset) => ({ role: "user" as const, content: item.text, diaId: `t${start + offset}` })) }],
      { containerTag: USER },
    );
    const done = Math.min(corpus.length, start + 1000);
    const rate = (Date.now() - started) / (done - stored);
    console.log(`ingested ${done}/${corpus.length}, ${rate.toFixed(1)} ms a memory`);
  }
  const ingestMs = Date.now() - started;

  const scored = questions.filter((question) => !isAbstention(question));
  const bm25 = channels.includes("bm25") ? prepareBm25(corpus.map((item) => item.text)) : null;
  let vectors: number[][] | null = null;

  const summary: Record<string, Record<string, number>> = {};
  for (const channel of channels) {
    const path = join(runDir, `${channel}.jsonl`);
    const done = new Map<string, { rankings: number[]; ms: number }>();
    if (existsSync(path)) {
      for (const line of readFileSync(path, "utf8").split("\n")) {
        if (!line.trim()) continue;
        const row = JSON.parse(line) as { questionId: string; rankings: number[]; ms: number };
        done.set(row.questionId, row);
      }
    }
    for (const [position, question] of scored.entries()) {
      if (done.has(question.question_id)) continue;
      const t0 = Date.now();
      let rankings: number[];
      if (channel === "bm25") rankings = (bm25 as NonNullable<typeof bm25>)(question.question, LIMIT);
      else if (channel === "dense") {
        if (!vectors) {
          const texts = corpus.map((item) => item.text.trim());
          const filled = texts.map((text, index) => ({ text, index })).filter((entry) => entry.text.length > 0);
          const result = await embedMany({ model: embedding, values: filled.map((entry) => entry.text) });
          vectors = texts.map(() => [] as number[]);
          filled.forEach((entry, i) => ((vectors as number[][])[entry.index] = result.embeddings[i] as number[]));
          const width = result.embeddings[0]?.length ?? 0;
          vectors = vectors.map((vector) => (vector.length > 0 ? vector : new Array<number>(width).fill(0)));
        }
        rankings = denseRank(vectors, (await embed({ model: embedding, value: question.question })).embedding).slice(0, LIMIT);
      } else {
        const { channel: base, weights } = parseChannel(channel);
        const hits = await provider.search(question.question, { containerTag: USER, limit: LIMIT, channel: base, weights });
        rankings = hits.flatMap((hit) => (hit.fileId.startsWith("t") ? [Number(hit.fileId.slice(1))] : []));
      }
      const row = { questionId: question.question_id, rankings, ms: Date.now() - t0 };
      appendFileSync(path, `${JSON.stringify(row)}\n`);
      done.set(row.questionId, row);
      if ((position + 1) % 50 === 0) console.log(`${channel}: ${position + 1}/${scored.length}, last query ${row.ms} ms`);
    }

    const metrics = scored.map((question) => {
      const row = done.get(question.question_id) as { rankings: number[]; ms: number };
      const correct = [...new Set(ids.filter((id, index) => id.includes("answer") && question.answer_session_ids.includes(corpus[index]?.sessionId as string)))];
      return { ...scoreRanking(row.rankings, correct, ids), ms: row.ms, type: question.question_type };
    });
    // The first query of an embedding channel pays for embedding the whole store; report it apart.
    const latencies = metrics.map((m) => m.ms);
    summary[channel] = {
      "S R_all@5": mean(metrics.map((m) => m.session["recall_all@5"] ?? 0)),
      "S R_all@10": mean(metrics.map((m) => m.session["recall_all@10"] ?? 0)),
      "S nDCG@10": mean(metrics.map((m) => m.session["ndcg_any@10"] ?? 0)),
      "T R_all@10": mean(metrics.map((m) => m.turn["recall_all@10"] ?? 0)),
      "T R_all@50": mean(metrics.map((m) => m.turn["recall_all@50"] ?? 0)),
      "first ms": latencies[0] ?? 0,
      "p50 ms": percentile(latencies.slice(1), 0.5),
      "p95 ms": percentile(latencies.slice(1), 0.95),
    };
  }
  await provider.close();

  const columns = Object.keys(summary[channels[0] as string] ?? {});
  console.log(`\nLongMemEval_S as one user: ${corpus.length} memories, ${scored.length} questions. S = session level, T = turn level.`);
  console.log("channel".padEnd(16) + columns.map((column) => column.padEnd(12)).join(""));
  for (const channel of channels) {
    console.log(channel.padEnd(16) + columns.map((column) => {
      const value = summary[channel]?.[column] ?? 0;
      return (column.includes("ms") ? value.toFixed(0) : value.toFixed(3)).padEnd(12);
    }).join(""));
  }
  if (ingestMs > 1000) console.log(`ingest this run: ${(ingestMs / 60000).toFixed(1)} min`);
  const cost = costReport();
  if (cost.rows.length > 0) console.log(`sarvam: ₹${cost.inr.toFixed(2)}`);
  writeFileSync(join(runDir, "summary.json"), `${JSON.stringify({ memories: corpus.length, questions: scored.length, summary }, null, 2)}\n`);
}

await main();
