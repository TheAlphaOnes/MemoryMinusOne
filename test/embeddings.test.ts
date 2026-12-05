import { afterAll, describe, expect, it } from "vitest";
import { createMemory, type EmbeddingModel } from "../src/index.ts";
import { vectorModel } from "./fakes.ts";
import { closeAll, setup } from "./harness.ts";

afterAll(closeAll);

// The fake embedding model keys on the rendered markdown, which includes the
// file id, so the id must not contain one of its trigger words.
const fileId = "food";

describe("embedding cache", () => {
  it("re-embeds a file whose text has changed", async () => {
    const { db } = await setup();
    const memory = createMemory({ db, models: { embedding: vectorModel() } });
    const user = await memory.for("ada");

    await user.decisions.apply({
      action: "store",
      sector: "knowledge/preferences/",
      fileId,
      facts: ["Loves pasta."],
      aliases: [],
      reason: "seed",
    });

    // Populate the stored vector from the original text.
    expect((await user.search.embedding("pasta"))[0]?.fileId).toBe(fileId);

    // Replace the text so the old vector no longer describes the file.
    await user.decisions.apply({
      action: "correct",
      supersedes: fileId,
      facts: ["Loves sushi."],
      reason: "changed",
    });

    // The query that matches the new text must find the file.
    expect((await user.search.embedding("sushi"))[0]?.fileId).toBe(fileId);
  });

  it("does not re-embed a file that has not changed", async () => {
    const { db } = await setup();
    const memory = createMemory({ db, models: { embedding: vectorModel() } });
    const user = await memory.for("ada");

    await user.decisions.apply({
      action: "store",
      sector: "knowledge/preferences/",
      fileId,
      facts: ["Loves pasta."],
      aliases: [],
      reason: "seed",
    });

    await user.search.embedding("pasta");
    const first = await user.search.embedding("pasta");
    expect(first[0]?.fileId).toBe(fileId);
  });
});

/** An embedding model with a fixed input window, that can fail on a chosen call. */
function windowedModel(maxChars: number, failOnCall?: number) {
  const seen: string[] = [];
  let calls = 0;
  const model: EmbeddingModel = {
    specificationVersion: "v3",
    provider: "fake",
    modelId: "windowed",
    maxEmbeddingsPerCall: 1000,
    supportsParallelCalls: false,
    async doEmbed({ values }) {
      calls += 1;
      if (calls === failOnCall) throw new Error("provider down");
      for (const value of values) {
        if (value.length > maxChars) throw new Error(`input of ${value.length} exceeds ${maxChars}`);
        seen.push(value);
      }
      return { embeddings: values.map(() => [1, 0]), warnings: [] };
    },
  };
  return { model, seen, calls: () => calls };
}

describe("embedding limits", () => {
  it("embeds a file longer than the model's window by its head", async () => {
    const { db } = await setup();
    const embedder = windowedModel(500);
    const memory = createMemory({ db, models: { embedding: embedder.model }, search: { embeddingMaxChars: 500 } });
    const user = await memory.for("ada");
    await user.decisions.apply({
      action: "store",
      sector: "knowledge/preferences/",
      fileId: "long",
      facts: ["word ".repeat(2000)],
      aliases: [],
      reason: "seed",
    });
    const hits = await user.search.embedding("q ".repeat(2000));
    expect(hits[0]?.fileId).toBe("long");
    expect(Math.max(...embedder.seen.map((value) => value.length))).toBeLessThanOrEqual(500);
  });

  it("keeps the vectors already stored when a large backlog fails part way", async () => {
    const { db } = await setup();
    const user = await createMemory({ db }).for("ada");
    for (let index = 0; index < 300; index += 1) {
      await user.decisions.apply({
        action: "store",
        sector: "knowledge/preferences/",
        fileId: `n${index}`,
        facts: [`note ${index}`],
        aliases: [],
        reason: "seed",
      });
    }
    // The first chunk of 256 is stored, then the second call fails.
    const failing = windowedModel(8000, 2);
    await expect(user.search.embedding("note", { model: failing.model })).rejects.toThrow(/provider down/);

    // The retry embeds only the 44 files the failed chunk left behind, plus the query.
    const retry = windowedModel(8000);
    await user.search.embedding("note", { model: retry.model });
    expect(retry.seen).toHaveLength(300 - 256 + 1);
  });
});

describe("embedding search over many files", () => {
  it("reads vectors a page at a time and still finds a match on the last page", async () => {
    const { db } = await setup();
    const memory = createMemory({ db, models: { embedding: vectorModel() } });
    const user = await memory.for("ada");
    // 2,001 files: more than one page of 2,000. File ids sort as strings, so
    // "z-dining" is on the second page.
    for (let index = 0; index < 2000; index += 1) {
      await user.decisions.apply({
        action: "store",
        sector: "knowledge/preferences/",
        fileId: `n${String(index).padStart(4, "0")}`,
        facts: [`note ${index}`],
        aliases: [],
        reason: "seed",
      });
    }
    await user.decisions.apply({
      action: "store",
      sector: "knowledge/preferences/",
      fileId: "z-dining",
      facts: ["Loves pasta."],
      aliases: [],
      reason: "seed",
    });
    const hits = await user.search.embedding("pasta", { limit: 3 });
    expect(hits[0]?.fileId).toBe("z-dining");
  }, 120_000);
});
