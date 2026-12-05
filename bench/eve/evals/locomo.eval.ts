import { appendFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { defineEval } from "eve/evals";
import { equals } from "eve/evals/expect";
import { judge } from "./lib/judge";
import { answered, locomoQuestions } from "./lib/locomo";

/**
 * LoCoMo answered by a real agent running in Eve, with Memory Minus One as
 * its memory. Each question is a fresh session for that conversation's
 * memory user. The answer is judged with Mem0's prompt and appended to
 * results/<MMO_EVE_NAME>.jsonl with the tools the agent called; a rerun skips
 * questions already there.
 */
const name = process.env.MMO_EVE_NAME ?? `locomo-${process.env.MMO_EVE_MODE ?? "tools"}`;
const out = resolve("results", `${name}.jsonl`);
mkdirSync(resolve("results"), { recursive: true });
const done = answered(out);

export default locomoQuestions().map((item) =>
  defineEval({
    description: `${item.category}: ${item.question}`,
    async test(t) {
      if (done.has(item.id)) return t.skip("answered in an earlier run");
      const started = Date.now();
      const turn = await t.send(`[memory user: ${item.userId}]\n${item.question}`);
      const answer = turn.message ?? "";
      const correct = await judge(item.question, item.gold, answer);
      const tools = (turn.toolCalls ?? []).map((call: { toolName?: string; name?: string }) => call.toolName ?? call.name ?? "?");
      appendFileSync(
        out,
        `${JSON.stringify({ id: item.id, type: item.category, question: item.question, gold: item.gold, hypothesis: answer, label: correct ? 1 : 0, tools, ms: Date.now() - started })}\n`,
      );
      t.succeeded();
      t.check(correct, equals(true));
    },
  }),
);
