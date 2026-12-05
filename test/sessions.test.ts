import { afterAll, describe, expect, it } from "vitest";
import { ensureMemoryTables, inspectMemoryTables } from "../src/index.ts";
import { textModel } from "./fakes.ts";
import { closeAll, setup, toolCall } from "./harness.ts";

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

describe("session start", () => {
  it("is created by its first compaction, which keeps the start the caller gives", async () => {
    const { user } = await setup();
    const first = await user.sessions.compact({ sessionId: "s", messages, model: recap, startedAt: "2026-09-19T08:00:00.000Z" });
    expect(first.openedAt).toBe("2026-09-19T08:00:00.000Z");
    const later = await user.sessions.compact({ sessionId: "s", messages, model: recap, startedAt: "2026-09-20T08:00:00.000Z" });
    expect(later.openedAt).toBe("2026-09-19T08:00:00.000Z");
  });

  it("falls back to the first compaction when the caller does not say", async () => {
    const { user } = await setup();
    const before = Date.now();
    const first = await user.sessions.compact({ sessionId: "s", messages, model: recap });
    expect(Date.parse(first.openedAt ?? "")).toBeGreaterThanOrEqual(before - 1000);
  });
});

describe("session history", () => {
  it("keeps the messages a compaction was handed, a page at a time", async () => {
    const { user } = await setup();
    await user.sessions.compact({ sessionId: "s", messages, model: recap });
    expect(await user.sessions.transcript("s")).toEqual({ sessionId: "s", total: 3, offset: 0, messages });
    expect((await user.sessions.transcript("s", { offset: 1, limit: 1 })).messages).toEqual([messages[1]]);
    expect((await user.sessions.transcript("s", { limit: 10_000 })).messages).toHaveLength(3);
    expect(await user.sessions.transcript("never")).toEqual({ sessionId: "never", total: 0, offset: 0, messages: [] });
  });

  it("does not repeat a message when the same chat is compacted again", async () => {
    const { user } = await setup();
    await user.sessions.compact({ sessionId: "s", messages: messages.slice(0, 2), model: recap });
    await user.sessions.compact({ sessionId: "s", messages, model: recap });
    await user.sessions.compact({ sessionId: "s", messages: [...messages.slice(2), { id: "m4", role: "assistant", content: "ordering" }], model: recap });
    const ids = (await user.sessions.transcript("s")).messages.map((message) => message.id);
    expect(ids).toEqual(["m1", "m2", "m3", "m4"]);
  });

  it("adds messages without ids every time, since it cannot recognise them", async () => {
    const { user } = await setup();
    const bare = [{ role: "user", content: "hi" }];
    await user.sessions.compact({ sessionId: "s", messages: bare, model: recap });
    await user.sessions.compact({ sessionId: "s", messages: bare, model: recap });
    expect((await user.sessions.transcript("s")).total).toBe(2);
  });

  it("lists chats newest first with their topics, without loading transcripts", async () => {
    const { user } = await setup();
    await user.sessions.compact({ sessionId: "monday", messages, model: recap, startedAt: "2026-09-14T09:00:00.000Z" });
    await user.sessions.compact({ sessionId: "wednesday", messages, model: recap, startedAt: "2026-09-16T09:00:00.000Z" });
    const listed = await user.sessions.list();
    expect(listed.map((chat) => chat.sessionId)).toEqual(["wednesday", "monday"]);
    expect(listed[0]).toEqual({ sessionId: "wednesday", openedAt: "2026-09-16T09:00:00.000Z", writtenAt: expect.any(String), anchors: ["dinner"] });
  });

  it("gives the agent the list, a gist, or the full chat through one read-only tool", async () => {
    const { user } = await setup();
    await user.sessions.compact({ sessionId: "s", messages, model: recap });
    const before = (await user.history.log()).length;
    const tool = user.tools().sessions;
    const run = (input: { id?: string; detail?: "gist" | "full"; offset?: number; limit?: number }) => tool.execute?.(input, toolCall);
    expect(await run({})).toMatchObject([{ sessionId: "s", anchors: ["dinner"] }]);
    expect(await run({ id: "s" })).toMatchObject({ sessionId: "s", anchors: ["dinner"] });
    expect(await run({ id: "s", detail: "full", limit: 2 })).toMatchObject({ total: 3, messages: messages.slice(0, 2) });
    expect((await user.history.log()).length).toBe(before);
  });

  it("keeps one user's chats from another", async () => {
    const { user, memory } = await setup();
    await user.sessions.compact({ sessionId: "shared-id", messages, model: recap });
    await memory.users.create({ id: "bob", name: "Bob", timezone: null, email: null });
    const bob = await memory.for("bob");
    expect(await bob.sessions.list()).toEqual([]);
    expect((await bob.sessions.transcript("shared-id")).total).toBe(0);
  });

  it("adds the transcript column to a session table created before transcripts", async () => {
    const { db, raw, user } = await setup();
    await raw("drop table mmo_session_recap");
    await raw(`create table mmo_session_recap (
      user_id text not null, session_id text not null, opened_at timestamptz not null, written_at timestamptz,
      from_message_id text, to_message_id text, anchors jsonb not null, open_loops jsonb not null,
      identifiers jsonb not null, completed jsonb not null, primary key (user_id, session_id))`);
    await raw(`insert into mmo_session_recap values ('ada', 'old', now(), now(), null, null, '["kept"]', '[]', '[]', '[]')`);
    await ensureMemoryTables(db);
    expect(await user.sessions.read("old")).toMatchObject({ anchors: ["kept"] });
    expect((await user.sessions.transcript("old")).total).toBe(0);
    await user.sessions.compact({ sessionId: "old", messages, model: recap });
    expect((await user.sessions.transcript("old")).total).toBe(3);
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
