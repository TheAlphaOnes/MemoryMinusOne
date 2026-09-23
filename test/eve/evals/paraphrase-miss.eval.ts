import { defineEval } from "eve/evals";
import { includes } from "eve/evals/expect";

export default defineEval({
  description: "A paraphrase with no keyword misses, and the agent says so instead of inventing a preference.",
  async test(t) {
    const turn = await t.send("Italian noodles I enjoy");
    t.succeeded();
    t.calledTool("minus-one__grep");
    t.check(turn.message, includes("do not have"));
  },
});
