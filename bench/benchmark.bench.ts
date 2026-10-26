import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { describe, expect, it } from "vitest";
import { createMemory, ensureMemoryTables, systemOneDecisionPlugin } from "../src/index.ts";
import { facts, questions } from "./dataset.ts";
import { decisionModel, embeddingModel, systemOneBaseUrl } from "./models.ts";

const channels = ["lexical", "embedding", "combined"] as const;
type Channel = (typeof channels)[number];

const pct = (part: number, whole: number) => (whole === 0 ? "n/a" : (part / whole).toFixed(2));

describe("memory benchmark", () => {
  it("scores retrieval and routing", async () => {
    const client = new PGlite();
    const db = drizzle(client) as never;
    await ensureMemoryTables(db);
    const memory = createMemory({ db, models: { embedding: embeddingModel } });
    await memory.users.create({ id: "bench", name: "Bench", timezone: "UTC", email: null });
    const user = await memory.for("bench");

    for (const fact of facts) {
      await user.decisions.apply({
        action: "store",
        sector: fact.sector,
        type: fact.kind,
        fileId: fact.fileId,
        facts: fact.facts,
        aliases: fact.aliases,
        reason: "benchmark",
      });
    }

    const search = async (channel: Channel, query: string) => {
      if (channel === "lexical") return user.search.lexical(query, { limit: 5 });
      if (channel === "embedding") return user.search.embedding(query, { limit: 5 });
      return user.search.combined(query, { limit: 5 });
    };

    const retrieval: Array<{
      channel: Channel;
      hit1: number;
      hit5: number;
      mrr: number;
      keyword: number;
      paraphrase: number;
    }> = [];

    for (const channel of channels) {
      let hit1 = 0;
      let hit5 = 0;
      let mrr = 0;
      let keyword = 0;
      let paraphrase = 0;
      let keywordN = 0;
      let paraphraseN = 0;

      for (const question of questions) {
        const hits = await search(channel, question.text);
        const rank = hits.findIndex((hit) => hit.fileId === question.expect);
        if (rank === 0) hit1 += 1;
        if (rank >= 0) hit5 += 1;
        if (rank >= 0) mrr += 1 / (rank + 1);
        if (question.style === "keyword") {
          keywordN += 1;
          if (rank === 0) keyword += 1;
        } else {
          paraphraseN += 1;
          if (rank === 0) paraphrase += 1;
        }
      }

      retrieval.push({
        channel,
        hit1: hit1 / questions.length,
        hit5: hit5 / questions.length,
        mrr: mrr / questions.length,
        keyword: keyword / keywordN,
        paraphrase: paraphrase / paraphraseN,
      });
    }

    console.log("\n=== retrieval ===");
    console.log("channel     recall@1  recall@5  mrr    keyword@1  paraphrase@1");
    for (const row of retrieval) {
      console.log(
        `${row.channel.padEnd(11)} ${row.hit1.toFixed(2).padEnd(9)} ${row.hit5
          .toFixed(2)
          .padEnd(9)} ${row.mrr.toFixed(2).padEnd(6)} ${row.keyword.toFixed(2).padEnd(10)} ${row.paraphrase.toFixed(2)}`,
      );
    }

    const plugin = systemOneDecisionPlugin({
      model: decisionModel,
      baseUrl: systemOneBaseUrl,
      minConfidence: 0,
    });

    let routed = 0;
    let correct = 0;
    let deferred = 0;
    const misses: string[] = [];
    const bands: Array<{ confidence: number; correct: boolean }> = [];

    for (const fact of facts) {
      const ticket = await user.decisions.decide(
        { source: "developer", text: fact.facts[0] ?? "" },
        { plugin },
      );
      if (ticket.action === "defer" || ticket.action === "drop") {
        deferred += 1;
        continue;
      }
      routed += 1;
      const hit = ticket.sector === fact.sector;
      if (hit) correct += 1;
      else misses.push(`${fact.fileId}: expected ${fact.sector}, got ${ticket.sector}`);
      bands.push({ confidence: Number(/confidence ([\d.]+)/.exec(ticket.reason)?.[1] ?? 0), correct: hit });
    }

    console.log("\n=== routing (laya) ===");
    console.log(`sector accuracy  ${pct(correct, facts.length)}  (${correct}/${facts.length})`);
    console.log(`routed           ${routed}`);
    console.log(`deferred         ${deferred}`);
    console.log("accuracy by confidence band:");
    for (const floor of [0, 0.3, 0.5, 0.7]) {
      const band = bands.filter((entry) => entry.confidence >= floor);
      const hits = band.filter((entry) => entry.correct).length;
      console.log(
        `  >= ${floor.toFixed(1)}   ${pct(hits, band.length).padEnd(5)} (${hits}/${band.length})`,
      );
    }
    for (const miss of misses) console.log(`  miss  ${miss}`);

    // The wiring is what this asserts. The numbers above are the output.
    expect(retrieval.some((row) => row.hit5 > 0)).toBe(true);
    expect(routed).toBeGreaterThan(0);

    await client.close();
  });
});
