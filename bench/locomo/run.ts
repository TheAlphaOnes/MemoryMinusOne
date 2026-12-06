import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { MmoProvider, parseChannel, toFileId } from "../memorybench/provider.ts";
import { costReport } from "../sarvam.ts";
import { cachedEmbedding } from "../embedding-cache.ts";
import { embeddingModel } from "../models.ts";
import {
  LOCOMO_CATEGORIES,
  LOCOMO_PATH,
  downloadLocomo,
  loadLocomo,
  resolveEvidence,
  turnIds,
  type LocomoQuestion,
} from "./dataset.ts";
import { aggregate, groupByCategory, scoreQuestion, type QuestionScore } from "./score.ts";

/**
 * LoCoMo retrieval benchmark for Memory Minus One.
 *
 * The dataset is the one MemoryBench runs (snap-research/locomo). Scoring is
 * against the dataset's own evidence ids rather than a judge model, so the
 * numbers are reproducible and do not depend on an API key.
 *
 *   pnpm bench:locomo --download
 *   pnpm bench:locomo --conversations 1 --questions 20 --run smoke
 *   pnpm bench:locomo --channels embedding
 *
 * Each channel appends one line per question to
 * bench/locomo/run/<run>/<channel>.jsonl and skips questions already stored
 * there, so an interrupted run resumes instead of starting over. Delete the
 * directory to start clean, or pass --clean.
 */

type Channel = string;
const CHANNELS: Channel[] = ["lexical", "embedding", "combined"];
const SEARCH_LIMIT = 30;

function flag(name: string): boolean {
  return process.argv.includes(`--${name}`);
}

function option(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function numberOption(name: string): number | undefined {
  const raw = option(name);
  if (raw === undefined) return undefined;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) throw new Error(`--${name} needs a positive number`);
  return value;
}

const pct = (value: number) => value.toFixed(3);

type PlannedQuestion = {
  sampleId: string;
  question: LocomoQuestion;
  /** Evidence mapped to file ids, the same form the ranking holds. */
  evidence: string[];
};

type StoredResult = {
  questionId: string;
  category: number;
  evidence: string[];
  ranking: string[];
};

function readStored(path: string): StoredResult[] {
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as StoredResult)
    .filter((row) => row && typeof row.questionId === "string" && Array.isArray(row.ranking));
}

function printTable(title: string, rows: Array<{ label: string; scores: QuestionScore[] }>, ks: number[]) {
  console.log(`\n${title}`);
  const header = ["", "n", ...ks.map((k) => `recall@${k}`), "mrr", "ndcg"];
  console.log(header.map((cell, index) => cell.padEnd(index === 0 ? 14 : 10)).join(""));
  for (const row of rows) {
    const summary = aggregate(row.scores, ks);
    const cells = [
      row.label,
      String(summary.questions),
      ...ks.map((k) => pct(summary.recall[k])),
      pct(summary.mrr),
      pct(summary.ndcg),
    ];
    console.log(cells.map((cell, index) => cell.padEnd(index === 0 ? 14 : 10)).join(""));
  }
}

async function main() {
  if (flag("download")) {
    console.log(`Downloading LoCoMo to ${LOCOMO_PATH}`);
    await downloadLocomo();
  }

  const conversations = loadLocomo();
  const conversationLimit = numberOption("conversations");
  const questionLimit = numberOption("questions");
  const selected = conversationLimit ? conversations.slice(0, conversationLimit) : conversations;
  const requested = option("channels");
  const channels = requested
    ? (requested.split(",").map((name) => name.trim()) as Channel[])
    : CHANNELS;
  for (const channel of channels) parseChannel(channel);
  const runName = option("run") ?? "full";
  const runDir = join(process.cwd(), "bench", "locomo", "run", runName);
  const dbDir = join(runDir, "db");
  if (flag("clean")) {
    rmSync(runDir, { recursive: true, force: true });
  }
  // PGlite creates the database directory itself but not its parent.
  mkdirSync(runDir, { recursive: true });
  // Persisting the database is what makes a resumed run cheap: ingestion and
  // embeddings are already there, so only the unscored questions are paid for.
  if (!process.env.MMO_DATABASE_URL) process.env.MMO_PGLITE_DIR = dbDir;

  const ks = [1, 5, 10, SEARCH_LIMIT];

  const provider = new MmoProvider();
  await provider.initialize({
    embedding: cachedEmbedding(embeddingModel(), join(process.cwd(), "bench", "locomo", "data", "embeddings.jsonl")),
    channel: "combined",
    ingest: option("decide") === "laya" ? "laya" : option("decide") === "prism" ? "prism" : "raw",
    dated: process.argv.includes("--dated"),
  });

  const ingestStart = Date.now();
  let turns = 0;
  const planned: PlannedQuestion[] = [];
  let withoutEvidence = 0;

  for (const conversation of selected) {
    // Plan the questions before deciding whether to ingest: a resumed run skips
    // the ingest, and its questions still have to be scored.
    const ids = turnIds(conversation);
    const questions = questionLimit ? conversation.questions.slice(0, questionLimit) : conversation.questions;
    for (const question of questions) {
      const evidence = resolveEvidence(question, ids).map(toFileId);
      if (evidence.length === 0) {
        withoutEvidence += 1;
        continue;
      }
      planned.push({ sampleId: conversation.sampleId, question, evidence });
    }

    turns += conversation.sessions.reduce((total, session) => total + session.turns.length, 0);
    if (await provider.has(conversation.sampleId)) {
      console.log(`skipped ${conversation.sampleId}: already ingested`);
      continue;
    }
    const sessions = conversation.sessions.map((session) => ({
      sessionId: session.sessionId,
      metadata: { date: session.date },
      messages: session.turns.map((turn) => ({
        role: "user" as const,
        content: turn.text,
        speaker: turn.speaker,
        diaId: turn.diaId,
      })),
    }));
    await provider.ingest(sessions, { containerTag: conversation.sampleId });
    console.log(
      `ingested ${conversation.sampleId}: ${sessions.length} sessions, ${sessions.reduce(
        (total, session) => total + session.messages.length,
        0,
      )} turns`,
    );
  }
  const ingestMs = Date.now() - ingestStart;

  const byChannel = new Map<Channel, QuestionScore[]>();
  const searchStart = Date.now();

  for (const channel of channels) {
    mkdirSync(runDir, { recursive: true });
    const path = join(runDir, `${channel}.jsonl`);
    if (flag("clean")) writeFileSync(path, "");

    const stored = readStored(path);
    const done = new Set(stored.map((row) => row.questionId));
    const scores: QuestionScore[] = stored.map((row) =>
      scoreQuestion({
        questionId: row.questionId,
        category: row.category,
        ranking: row.ranking,
        evidence: row.evidence,
        ks,
      }),
    );

    for (const item of planned) {
      if (done.has(item.question.questionId)) continue;
      const { channel: base, weights } = parseChannel(channel);
      const hits = await provider.search(item.question.question, {
        containerTag: item.sampleId,
        limit: SEARCH_LIMIT,
        channel: base,
        weights,
      });
      const ranking = hits.map((hit) => hit.fileId);
      const storedResult = {
        questionId: item.question.questionId,
        category: item.question.category,
        evidence: item.evidence,
        ranking,
      };
      appendFileSync(path, `${JSON.stringify(storedResult)}\n`);
      done.add(item.question.questionId);
      scores.push(scoreQuestion({ ...storedResult, ks }));
    }

    byChannel.set(channel, scores);
    console.log(`searched ${channel}: ${scores.length} questions (${stored.length} resumed)`);
  }
  const searchMs = Date.now() - searchStart;

  const scored = planned.length;
  console.log(
    `\nLoCoMo run "${runName}": ${selected.length} conversations, ${turns} turns, ${scored} scored questions, ${withoutEvidence} without resolvable evidence`,
  );
  console.log(
    `ingest ${(ingestMs / 1000).toFixed(1)}s, search ${(searchMs / 1000).toFixed(1)}s (${channels.length} channels x ${scored} questions)`,
  );

  printTable(
    "retrieval",
    channels.map((channel) => ({ label: channel, scores: byChannel.get(channel) ?? [] })),
    ks,
  );

  const combined = byChannel.get("combined");
  if (combined && combined.length > 0) {
    const groups = groupByCategory(combined);
    printTable(
      "combined, by category",
      [...groups.keys()]
        .sort((left, right) => left - right)
        .map((category) => ({
          label: `${category} ${LOCOMO_CATEGORIES[category] ?? "unknown"}`,
          scores: groups.get(category) ?? [],
        })),
      ks,
    );
    printTable("combined, headline (categories 1-4, as published LoCoMo results report)", [
      { label: "headline", scores: combined.filter((score) => score.category !== 5) },
    ], ks);
  }

  const cost = costReport();
  if (cost.rows.length > 0) console.log(`\nsarvam: ${cost.rows.map((row) => `${row.model} ${row.calls} calls`).join(", ")}; ₹${cost.inr.toFixed(2)}`);

  const out = option("json");
  if (out) {
    const payload = Object.fromEntries(
      channels.map((channel) => {
        const scores = byChannel.get(channel) ?? [];
        return [
          channel,
          {
            ...aggregate(scores, ks),
            byCategory: Object.fromEntries(
              [...groupByCategory(scores).entries()].map(([category, group]) => [
                LOCOMO_CATEGORIES[category] ?? String(category),
                aggregate(group, ks),
              ]),
            ),
          },
        ];
      }),
    );
    writeFileSync(
      out,
      JSON.stringify({ conversations: selected.length, turns, scored, withoutEvidence, ks, channels: payload }, null, 2),
    );
    console.log(`\nwrote ${out}`);
  }

  await provider.close();
}

await main();
