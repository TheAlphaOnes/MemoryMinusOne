import { afterAll, describe, expect, it } from "vitest";
import { ensureMemoryTables, inspectMemoryTables } from "../src/index.ts";
import { textModel } from "./fakes.ts";
import { closeAll, setup } from "./harness.ts";

afterAll(closeAll);

const recap = textModel(JSON.stringify({ anchors: ["dinner"], openLoops: [], identifiers: [], completed: [] }));
const messages = [
  { id: "m1", role: "user", content: "hi" },
  { id: "m2", role: "assistant", content: "hello" },
  { id: "m3", role: "user", content: "pasta tonight" },
];

describe("session range", () => {
  it("stores the range the caller names", async () => {
    const { user } = await setup();
    const stored = await user.sessions.compact({ sessionId: "s", messages, model: recap, fromMessageId: "m2", toMessageId: "m2" });
    expect(stored).toMatchObject({ fromMessageId: "m2", toMessageId: "m2" });
  });

  it("defaults the range to the first and last messages with ids", async () => {
    const { user } = await setup();
    const stored = await user.sessions.compact({ sessionId: "s", messages: [{ role: "system", content: "x" }, ...messages], model: recap });
    expect(stored).toMatchObject({ fromMessageId: "m1", toMessageId: "m3" });
  });

  it("reads an unknown session with the same shape as a stored one", async () => {
    const { user } = await setup();
    const empty = await user.sessions.read("never-opened");
    const stored = await user.sessions.compact({ sessionId: "s", messages, model: recap });
    expect(Object.keys(empty).sort()).toEqual(Object.keys(stored).sort());
    expect(empty).toMatchObject({ openedAt: null, writtenAt: null, fromMessageId: null, toMessageId: null, anchors: [] });
  });
});

describe("schemas", () => {
  it("inspects the schema ensure created the tables in", async () => {
    const { db, raw } = await setup();
    await raw("drop schema if exists mmo_tenant cascade");
    await raw("create schema mmo_tenant");
    try {
      await raw("set search_path to mmo_tenant");
      const before = await inspectMemoryTables(db);
      expect(before.present).toEqual([]);
      await ensureMemoryTables(db);
      const after = await inspectMemoryTables(db);
      expect(after.missing).toEqual([]);
      expect(after.missingIndexes).toEqual([]);
      const tables = await raw("select table_name from information_schema.tables where table_schema = 'mmo_tenant'");
      expect(tables.map((row) => row.table_name)).toContain("mmo_commit");
    } finally {
      await raw("set search_path to public");
      await raw("drop schema if exists mmo_tenant cascade");
    }
  });
});
