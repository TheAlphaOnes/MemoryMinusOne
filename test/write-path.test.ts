import { afterAll, describe, expect, it } from "vitest";
import { ensureMemoryTables, inspectMemoryTables, llmDecisionPlugin } from "../src/index.ts";
import type { DecisionTicket } from "../src/index.ts";
import { closeAll, setup } from "./harness.ts";

afterAll(closeAll);

describe("write path", () => {
  it("refuses a ticket whose kind does not match the path", async () => {
    const { user } = await setup();
    await expect(
      user.decisions.apply({
        action: "store",
        sector: "knowledge/preferences/",
        type: "person",
        fileId: "wrong",
        facts: ["A person filed as a preference."],
        reason: "mismatch",
      }),
    ).rejects.toMatchObject({ code: "invalid_ticket" });
    expect(await user.history.log()).toEqual([]);
  });

  it("refuses to store over a file that already exists", async () => {
    const { user } = await setup();
    const ticket: DecisionTicket = {
      action: "store",
      sector: "knowledge/facts/",
      type: "fact",
      fileId: "one",
      facts: ["First."],
      reason: "first",
    };
    await user.decisions.apply(ticket);
    await expect(user.decisions.apply({ ...ticket, facts: ["Second."] })).rejects.toMatchObject({
      code: "file_exists",
    });
    expect((await user.files.read("one")).facts).toEqual(["First."]);
    expect(await user.history.log()).toHaveLength(1);
  });

  it("requires supersedes for a correction, and an existing file to correct", async () => {
    const { user } = await setup();
    await expect(
      user.decisions.apply({ action: "correct", facts: ["Corrected."], reason: "no target" }),
    ).rejects.toMatchObject({ code: "invalid_ticket" });
    await expect(
      user.decisions.apply({
        action: "correct",
        supersedes: "ghost",
        facts: ["Corrected."],
        reason: "unknown target",
      }),
    ).rejects.toMatchObject({ code: "unknown_file" });
    expect(await user.history.log()).toEqual([]);
  });

  it("rejects a ticket with no facts, no reason, or an unknown sector", async () => {
    const { user } = await setup();
    await expect(
      user.decisions.apply({
        action: "store",
        sector: "knowledge/facts/",
        type: "fact",
        fileId: "empty",
        facts: [],
        reason: "no facts",
      }),
    ).rejects.toMatchObject({ code: "invalid_ticket" });

    await expect(
      user.decisions.apply({
        action: "store",
        sector: "knowledge/facts/",
        type: "fact",
        fileId: "quiet",
        facts: ["Something."],
      } as unknown as DecisionTicket),
    ).rejects.toMatchObject({ code: "invalid_ticket" });

    await expect(
      user.decisions.apply({
        action: "store",
        sector: "nope/",
        type: "fact",
        fileId: "lost",
        facts: ["Something."],
        reason: "unknown sector",
      }),
    ).rejects.toMatchObject({ code: "unknown_sector" });

    expect(await user.history.log()).toEqual([]);
  });

  it("needs a plugin to decide, and a model for the llm plugin", async () => {
    const { user } = await setup();
    await expect(user.decisions.decide({ source: "turn", text: "anything" })).rejects.toMatchObject({
      code: "plugin_required",
    });
    await expect(
      user.decisions.decide(
        { source: "turn", text: "anything" },
        { plugin: llmDecisionPlugin() },
      ),
    ).rejects.toMatchObject({ code: "model_required" });
  });

  it("is idempotent when the tables already exist", async () => {
    const { db, raw } = await setup();
    await ensureMemoryTables(db);
    await ensureMemoryTables(db);
    const after = await inspectMemoryTables(db);
    expect(after.missing).toEqual([]);
    const notes = await raw("select id from notes");
    expect(notes.map((row) => row.id)).toEqual(["keep"]);
  });
});
