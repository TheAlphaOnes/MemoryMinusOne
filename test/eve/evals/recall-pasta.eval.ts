import { defineEval } from "eve/evals";
import { includes } from "eve/evals/expect";

export default defineEval({
  description: "The eve agent finds the seeded pasta preference through Memory Minus One.",
  async test(t) {
    const turn = await t.send("What food do I like?");
    t.succeeded();
    t.calledTool("minus-one__grep");
    t.check(turn.message, includes("pasta"));
  },
});
