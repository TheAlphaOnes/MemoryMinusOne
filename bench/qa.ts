import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { LOCOMO_CATEGORIES, loadLocomo, type LocomoConversation } from "./locomo/dataset.ts";
import { isAbstention, loadLongMemEval, turnCorpus, type LongMemQuestion } from "./longmemeval/dataset.ts";
import { chat, costReport, limiter } from "./sarvam.ts";

/**
 * End-to-end question answering on LongMemEval_S and LoCoMo.
 *
 * A reader model answers each question from what memory retrieved, and a
 * judge model grades the answer against the gold one, with the prompts the
 * published results used: LongMemEval's own (src/evaluation/evaluate_qa.py,
 * src/generation/run_generation.py) and, for LoCoMo, Mem0's judge
 * (evaluation/metrics/llm_judge.py). Reader and judge come from different
 * model families, so the reader is not grading itself.
 *
 *   pnpm bench:qa --dataset longmemeval --context retrieval --from bench/longmemeval/run/server/combined.jsonl
 *   pnpm bench:qa --dataset longmemeval --context full      (the whole haystack, the long-context baseline)
 *   pnpm bench:qa --dataset longmemeval --context oracle    (only the evidence sessions, the ceiling)
 *   pnpm bench:qa --dataset locomo --context retrieval --from bench/locomo/run/server/combined.jsonl
 *
 * Results append to bench/qa/<name>.jsonl and a rerun skips what is there.
 */

let skipped = 0;
/** One question that cannot be answered, even after every retry, is logged and left for the next resume, not allowed to end the run. */
async function safely(id: string, task: () => Promise<void>): Promise<void> {
  try {
    await task();
  } catch (error) {
    skipped += 1;
    console.error(`skipped ${id}: ${(error as Error).message}`);
  }
}

const onlyCategory = (() => {
  const index = process.argv.indexOf("--category");
  return index >= 0 ? process.argv[index + 1] : undefined;
})();
const READER = process.env.MMO_READER ?? "sarvam-105b";
const JUDGE = process.env.MMO_JUDGE ?? "deepseekv4.1-flash-1017";
/** How hard the reader thinks before answering. The judge always answers directly. */
const READER_REASONING = (process.env.MMO_READER_REASONING ?? "none") as "none" | "low" | "medium" | "high";

const flag = (name: string) => process.argv.includes(`--${name}`);
function option(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

type Row = { id: string; type: string; hypothesis: string; label: boolean; contextTokens?: number };

function readRows(path: string): Map<string, Row> {
  if (!existsSync(path)) return new Map();
  const rows = new Map<string, Row>();
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      const row = JSON.parse(line) as Row;
      rows.set(row.id, row);
    } catch {
      // A line cut by an interrupted run is answered again.
    }
  }
  return rows;
}

function readRankings(path: string): Map<string, Array<number | string>> {
  const out = new Map<string, Array<number | string>>();
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (!line.trim()) continue;
    const row = JSON.parse(line) as { questionId: string; rankings?: number[]; ranking?: string[] };
    out.set(row.questionId, row.rankings ?? row.ranking ?? []);
  }
  return out;
}

// ---------- LongMemEval ----------

function lmeAnswerPrompt(history: string, date: string, question: string): string {
  return `I will give you several history chats between you and a user. Please answer the question based on the relevant chat history. Answer the question step by step: first extract all the relevant information, and then reason over the information to get the answer.\n\n\nHistory Chats:\n\n${history}\n\nCurrent Date: ${date}\nQuestion: ${question}\nAnswer (step by step):`;
}

function lmeJudgePrompt(task: string, question: string, answer: string, response: string, abstention: boolean): string {
  if (abstention) {
    return `I will give you an unanswerable question, an explanation, and a response from a model. Please answer yes if the model correctly identifies the question as unanswerable. The model could say that the information is incomplete, or some other information is given but the asked information is not.\n\nQuestion: ${question}\n\nExplanation: ${answer}\n\nModel Response: ${response}\n\nDoes the model correctly identify the question as unanswerable? Answer yes or no only.`;
  }
  const base = "I will give you a question, a correct answer, and a response from a model. Please answer yes if the response contains the correct answer. Otherwise, answer no. If the response is equivalent to the correct answer or contains all the intermediate steps to get the correct answer, you should also answer yes. If the response only contains a subset of the information required by the answer, answer no.";
  if (task === "temporal-reasoning") {
    return `${base} In addition, do not penalize off-by-one errors for the number of days. If the question asks for the number of days/weeks/months, etc., and the model makes off-by-one errors (e.g., predicting 19 days when the answer is 18), the model's response is still correct. \n\nQuestion: ${question}\n\nCorrect Answer: ${answer}\n\nModel Response: ${response}\n\nIs the model response correct? Answer yes or no only.`;
  }
  if (task === "knowledge-update") {
    return `I will give you a question, a correct answer, and a response from a model. Please answer yes if the response contains the correct answer. Otherwise, answer no. If the response contains some previous information along with an updated answer, the response should be considered as correct as long as the updated answer is the required answer.\n\nQuestion: ${question}\n\nCorrect Answer: ${answer}\n\nModel Response: ${response}\n\nIs the model response correct? Answer yes or no only.`;
  }
  if (task === "single-session-preference") {
    return `I will give you a question, a rubric for desired personalized response, and a response from a model. Please answer yes if the response satisfies the desired response. Otherwise, answer no. The model does not need to reflect all the points in the rubric. The response is correct as long as it recalls and utilizes the user's personal information correctly.\n\nQuestion: ${question}\n\nRubric: ${answer}\n\nModel Response: ${response}\n\nIs the model response correct? Answer yes or no only.`;
  }
  return `${base} \n\nQuestion: ${question}\n\nCorrect Answer: ${answer}\n\nModel Response: ${response}\n\nIs the model response correct? Answer yes or no only.`;
}

/** Sessions rendered the way run_generation.py does: by date, as JSON turn lists. */
function renderSessions(chunks: Array<{ date: string; order: number; turns: Array<{ role: string; content: string }> }>): string {
  return chunks
    .sort((left, right) => left.date.localeCompare(right.date) || left.order - right.order)
    .map((chunk, index) => `\n### Session ${index + 1}:\nSession Date: ${chunk.date}\nSession Content:\n\n${JSON.stringify(chunk.turns)}\n`)
    .join("");
}

/**
 * Retrieved user turns become rounds: the user turn and the assistant reply
 * that followed it. That is the paper's key = user turn, value = round
 * design. Rounds from one session are grouped under that session's date.
 */
function lmeRetrievedHistory(question: LongMemQuestion, ranking: number[], topK: number): string {
  const corpus = turnCorpus(question);
  // Map corpus index back to (session, turn index) in the haystack.
  const positions: Array<{ session: number; turn: number }> = [];
  question.haystack_sessions.forEach((session, s) => session.forEach((turn, t) => turn.role === "user" && positions.push({ session: s, turn: t })));
  if (positions.length !== corpus.length) throw new Error("corpus and haystack disagree");
  const bySession = new Map<number, Set<number>>();
  for (const index of ranking.slice(0, topK)) {
    const position = positions[index];
    if (!position) continue;
    const turns = bySession.get(position.session) ?? new Set<number>();
    turns.add(position.turn);
    if (question.haystack_sessions[position.session]?.[position.turn + 1]?.role === "assistant") turns.add(position.turn + 1);
    bySession.set(position.session, turns);
  }
  return renderSessions(
    [...bySession.entries()].map(([s, turns]) => ({
      date: question.haystack_dates[s] as string,
      order: s,
      turns: [...turns].sort((a, b) => a - b).map((t) => {
        const turn = question.haystack_sessions[s]?.[t] as { role: string; content: string };
        return { role: turn.role, content: turn.content };
      }),
    })),
  );
}

function lmeFullHistory(question: LongMemQuestion, onlyEvidence: boolean, keepFraction = 1): string {
  let indices = question.haystack_sessions.map((_, s) => s);
  if (onlyEvidence) indices = indices.filter((s) => question.answer_session_ids.includes(question.haystack_session_ids[s] as string));
  // Keeping the newest sessions when the window is too small, as a long-context reader would.
  indices = indices.slice(Math.floor(indices.length * (1 - keepFraction)));
  return renderSessions(
    indices.map((s) => ({
      date: question.haystack_dates[s] as string,
      order: s,
      turns: (question.haystack_sessions[s] ?? []).map((turn) => ({ role: turn.role, content: turn.content })),
    })),
  );
}

async function answerWithin(build: (keep: number) => string, finish: (history: string) => string): Promise<{ text: string; kept: number }> {
  // A history that overflows the reader's window is cut from the oldest end and retried.
  for (const keep of [1, 0.85, 0.7, 0.55, 0.4]) {
    try {
      return { text: await chat(READER, finish(build(keep)), { maxTokens: 800, reasoning: READER_REASONING }), kept: keep };
    } catch (error) {
      const message = String((error as Error).message);
      if (!/400|context|too long|maximum|length/i.test(message)) throw error;
    }
  }
  throw new Error("history does not fit even at 40%");
}

async function longmemeval(context: string, from: string | undefined, topK: number, out: string, limit: number, concurrency: number) {
  const questions = (await loadLongMemEval()).slice(0, limit);
  const rankings = from ? readRankings(from) : new Map();
  const done = readRows(out);
  const run = limiter(concurrency);
  let finished = 0;
  await Promise.all(
    questions.map((question) =>
      run(() => safely(question.question_id, async () => {
        if (done.has(question.question_id)) return;
        const finish = (history: string) => lmeAnswerPrompt(history, question.question_date, question.question);
        let hypothesis: string;
        if (context === "retrieval") {
          const ranking = rankings.get(question.question_id) as number[] | undefined;
          if (!ranking) throw new Error(`no ranking for ${question.question_id} in ${from}`);
          hypothesis = await chat(READER, finish(lmeRetrievedHistory(question, ranking, topK)), { maxTokens: 800, reasoning: READER_REASONING });
        } else {
          hypothesis = (await answerWithin((keep) => lmeFullHistory(question, context === "oracle", keep), finish)).text;
        }
        const verdict = await chat(JUDGE, lmeJudgePrompt(question.question_type, question.question, question.answer, hypothesis, isAbstention(question)), { maxTokens: 10 });
        const row: Row = { id: question.question_id, type: question.question_type, hypothesis, label: verdict.toLowerCase().includes("yes") };
        appendFileSync(out, `${JSON.stringify(row)}\n`);
        done.set(row.id, row);
        finished += 1;
        if (finished % 25 === 0) console.log(`${done.size}/${questions.length} answered, ₹${costReport().inr.toFixed(2)} so far`);
      })),
    ),
  );
  const rows = questions.map((question) => done.get(question.question_id)).filter((row): row is Row => !!row);
  report(`LongMemEval_S, ${context}${from ? ` from ${from}` : ""}`, rows, (row) => row.type);
}

// ---------- LoCoMo ----------

function locomoAnswerPrompt(context: string, question: string): string {
  return `You are answering a question about a long-running conversation between two people, using excerpts from their past chats. Each excerpt shows the date of the session it came from and who was speaking.\n\n${context}\n\nAnswer the question using only these excerpts. When the question asks when something happened, give the actual date, month, or year, working it out from the session date if the speaker used a relative time such as "last week". Answer in a short phrase, not a full explanation.\n\nQuestion: ${question}\nAnswer:`;
}

function locomoJudgePrompt(question: string, gold: string, generated: string): string {
  return `Your task is to label an answer to a question as 'CORRECT' or 'WRONG'. You will be given the following data:\n    (1) a question (posed by one user to another user), \n    (2) a 'gold' (ground truth) answer, \n    (3) a generated answer\nwhich you will score as CORRECT/WRONG.\n\nThe point of the question is to ask about something one user should know about the other user based on their prior conversations.\nThe gold answer will usually be a concise and short answer that includes the referenced topic, for example:\nQuestion: Do you remember what I got the last time I went to Hawaii?\nGold answer: A shell necklace\nThe generated answer might be much longer, but you should be generous with your grading - as long as it touches on the same topic as the gold answer, it should be counted as CORRECT. \n\nFor time related questions, the gold answer will be a specific date, month, year, etc. The generated answer might be much longer or use relative time references (like "last Tuesday" or "next month"), but you should be generous with your grading - as long as it refers to the same date or time period as the gold answer, it should be counted as CORRECT. Even if the format differs (e.g., "May 7th" vs "7 May"), consider it CORRECT if it's the same date.\n\nNow it's time for the real question:\nQuestion: ${question}\nGold answer: ${gold}\nGenerated answer: ${generated}\n\nFirst, provide a short (one sentence) explanation of your reasoning, then finish with CORRECT or WRONG. \nDo NOT include both CORRECT and WRONG in your response, or it will break the evaluation script.\n\nJust return the label CORRECT or WRONG in a json format with the key as "label".`;
}

const toFileId = (diaId: string) => diaId.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

function locomoContext(conversation: LocomoConversation, fileIds: string[] | null): string {
  const wanted = fileIds ? new Set(fileIds) : null;
  const lines: string[] = [];
  for (const session of conversation.sessions) {
    const turns = session.turns.filter((turn) => !wanted || wanted.has(toFileId(turn.diaId)));
    if (turns.length === 0) continue;
    lines.push(`[Session on ${session.date ?? "unknown date"}]`);
    for (const turn of turns) lines.push(`${turn.speaker}: ${turn.text}`);
  }
  return lines.join("\n");
}

async function locomo(context: string, from: string | undefined, topK: number, out: string, limit: number, concurrency: number) {
  const conversations = loadLocomo();
  const rankings = from ? readRankings(from) : new Map();
  const done = readRows(out);
  const run = limiter(concurrency);
  // The questions Mem0 and others report: categories 1-4. Adversarial (5) has no gold answer.
  const items = conversations.flatMap((conversation) =>
    conversation.questions
      .filter((question) => question.category !== 5 && (!from || rankings.has(question.questionId)))
      .filter((question) => !onlyCategory || LOCOMO_CATEGORIES[question.category] === onlyCategory)
      .map((question) => ({ conversation, question })),
  ).slice(0, limit);
  await Promise.all(
    items.map(({ conversation, question }) =>
      run(() => safely(question.questionId, async () => {
        if (done.has(question.questionId)) return;
        const ids = context === "retrieval" ? ((rankings.get(question.questionId) as string[]) ?? []).slice(0, topK) : null;
        const hypothesis = await chat(READER, locomoAnswerPrompt(locomoContext(conversation, ids), question.question), { maxTokens: 200, reasoning: READER_REASONING });
        const verdict = await chat(JUDGE, locomoJudgePrompt(question.question, String(question.answer), hypothesis), { maxTokens: 120 });
        const label = /"label"\s*:\s*"?CORRECT/i.test(verdict) || (/\bCORRECT\b/.test(verdict) && !/\bWRONG\b/.test(verdict));
        const row: Row = { id: question.questionId, type: LOCOMO_CATEGORIES[question.category] ?? String(question.category), hypothesis, label };
        appendFileSync(out, `${JSON.stringify(row)}\n`);
        done.set(row.id, row);
        if (done.size % 50 === 0) console.log(`${done.size}/${items.length} answered, ₹${costReport().inr.toFixed(2)} so far`);
      })),
    ),
  );
  const rows = items.map(({ question }) => done.get(question.questionId)).filter((row): row is Row => !!row);
  report(`LoCoMo (categories 1-4), ${context}${from ? ` from ${from}` : ""}`, rows, (row) => row.type);
}

function report(title: string, rows: Row[], group: (row: Row) => string) {
  const accuracy = (list: Row[]) => (list.length === 0 ? 0 : list.filter((row) => row.label).length / list.length);
  if (skipped > 0) console.log(`\n${skipped} questions skipped after retries; rerun the same command to answer them.`);
  console.log(`\n${title}: ${rows.length} questions, accuracy ${(100 * accuracy(rows)).toFixed(1)}%`);
  const groups = new Map<string, Row[]>();
  for (const row of rows) groups.set(group(row), [...(groups.get(group(row)) ?? []), row]);
  const averages: number[] = [];
  for (const [name, list] of [...groups.entries()].sort()) {
    averages.push(accuracy(list));
    console.log(`  ${name.padEnd(28)} ${String(list.length).padStart(5)}  ${(100 * accuracy(list)).toFixed(1)}%`);
  }
  console.log(`  task-averaged                      ${((100 * averages.reduce((a, b) => a + b, 0)) / Math.max(1, averages.length)).toFixed(1)}%`);
  const cost = costReport();
  for (const row of cost.rows) console.log(`  ${row.model}: ${row.calls} calls, ${row.input} in (${row.cached} cached), ${row.output} out, ${row.retries} retries, ₹${row.inr.toFixed(2)}`);
}

async function main() {
  const dataset = option("dataset") ?? "longmemeval";
  const context = option("context") ?? "retrieval";
  if (!["retrieval", "full", "oracle"].includes(context)) throw new Error("--context is retrieval, full, or oracle");
  if (context === "oracle" && dataset !== "longmemeval") throw new Error("oracle is a LongMemEval mode");
  const from = option("from");
  if (context === "retrieval" && !from) throw new Error("--from <retrieval jsonl> is required for retrieval");
  const topK = Number(option("top") ?? (dataset === "locomo" ? 20 : 10));
  const limit = Number(option("questions") ?? Infinity);
  const concurrency = Number(option("concurrency") ?? 8);
  const name = option("name") ?? `${dataset}-${context}${from ? `-${from.split("/").slice(-2).join("-").replace(".jsonl", "")}` : ""}-top${topK}`;
  mkdirSync(join(process.cwd(), "bench", "qa"), { recursive: true });
  const out = join(process.cwd(), "bench", "qa", `${name}.jsonl`);
  if (flag("clean")) writeFileSync(out, "");
  console.log(`reader ${READER} (reasoning ${READER_REASONING}), judge ${JUDGE}, writing ${out}`);
  if (dataset === "locomo") await locomo(context, from, topK, out, limit, concurrency);
  else await longmemeval(context, from, topK, out, limit, concurrency);
}

await main();
