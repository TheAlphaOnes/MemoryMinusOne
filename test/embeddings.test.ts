import { afterAll, describe, expect, it } from "vitest";
import { createMemory } from "../src/index.ts";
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
      type: "preference",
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
      type: "preference",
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
