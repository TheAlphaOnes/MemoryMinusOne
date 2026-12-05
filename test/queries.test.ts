import { afterAll, describe, expect, it } from "vitest";
import type { MemoryDatabase } from "../src/adapter/index.ts";
import { createMemory, inspectMemoryTables, memoryIndexNames } from "../src/index.ts";
import { vectorModel } from "./fakes.ts";
import { closeAll, committed, setup } from "./harness.ts";

afterAll(closeAll);

/** The same database, counting the statements sent outside a transaction. */
function counting(db: MemoryDatabase): { db: MemoryDatabase; reset: () => number } {
  let count = 0;
  const proxy = new Proxy(db, {
    get(target, property, receiver) {
      if (property === "execute") {
        return (query: Parameters<MemoryDatabase["execute"]>[0]) => {
          count += 1;
          return target.execute(query);
        };
      }
      const value = Reflect.get(target, property, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  return {
    db: proxy,
    reset: () => {
      const seen = count;
      count = 0;
      return seen;
    },
  };
}

async function grow(user: Awaited<ReturnType<typeof setup>>["user"], commits: number) {
  await user.decisions.apply({ action: "store", sector: "knowledge/facts/", fileId: "counter", facts: ["0"], reason: "start" });
  const ids: string[] = [];
  for (let index = 1; index < commits; index += 1) {
    ids.push(committed(await user.decisions.apply({ action: "correct", supersedes: "counter", facts: [String(index)], reason: `step ${index}` })));
  }
  return ids;
}

describe("port queries", () => {
  it("reads history in a constant number of statements as it grows", async () => {
    const { db } = await setup();
    const { db: counted, reset } = counting(db);
    const user = await createMemory({ db: counted }).for("ada");
    const ids = await grow(user, 25);
    const oldest = ids[0] ?? "";
    const newest = ids[ids.length - 1] ?? "";

    reset();
    await user.history.log();
    expect(reset()).toBe(1);
    await user.history.show(newest);
    expect(reset()).toBeLessThanOrEqual(2);
    await user.history.show(oldest, "counter");
    expect(reset()).toBeLessThanOrEqual(2);
    await user.files.read("counter");
    expect(reset()).toBe(1);
    await user.history.diff(newest);
    expect(reset()).toBeLessThanOrEqual(3);
  });

  it("orders the log by parent chain when commits share a timestamp", async () => {
    const { user, raw } = await setup();
    const ids = await grow(user, 6);
    await raw("update mmo_commit set created_at = '2026-01-01T00:00:00Z'");
    const log = await user.history.log();
    expect(log.map((commit) => commit.message)).toEqual(["step 5", "step 4", "step 3", "step 2", "step 1", "start"]);
    expect(log[0]?.id).toBe(ids[ids.length - 1]);
    for (let index = 0; index < log.length - 1; index += 1) {
      expect(log[index]?.parentId).toBe(log[index + 1]?.id);
    }
  });

  it("finds a file as of any commit along a long chain, including commits that did not touch it", async () => {
    const { user } = await setup();
    const ids = await grow(user, 30);
    await user.decisions.apply({ action: "store", sector: "knowledge/facts/", fileId: "other", facts: ["Unrelated."], reason: "other file" });
    const log = await user.history.log();
    const unrelated = log[0]?.id ?? "";
    expect((await user.history.show(unrelated, "counter")).files[0]?.facts).toEqual(["29"]);
    expect((await user.history.show(ids[9] ?? "", "counter")).files[0]?.facts).toEqual(["10"]);
    expect((await user.history.show(log[log.length - 1]?.id ?? "", "counter")).files[0]?.facts).toEqual(["0"]);
    await expect(user.history.show(log[log.length - 1]?.id ?? "", "other")).rejects.toMatchObject({ code: "unknown_file" });
  });

  it("creates mmo_ indexes and reports them", async () => {
    const { db, raw } = await setup();
    expect(memoryIndexNames.every((name) => name.startsWith("mmo_"))).toBe(true);
    expect((await inspectMemoryTables(db)).missingIndexes).toEqual([]);
    const indexes = (await raw("select indexname from pg_indexes where schemaname = 'public'")).map((row) => String(row.indexname));
    for (const name of memoryIndexNames) expect(indexes).toContain(name);
  });
});

describe("write path", () => {
  it("keeps the head commit on the user row, so a write never scans history for its parent", async () => {
    const { user, raw } = await setup();
    const ids = await grow(user, 5);
    const head = await raw(`select head_commit_id from mmo_user where id = 'ada'`);
    expect(head[0]?.head_commit_id).toBe(ids[ids.length - 1]);
    const log = await user.history.log();
    expect(log[0]?.id).toBe(ids[ids.length - 1]);
    expect(log[0]?.parentId).toBe(ids[ids.length - 2]);
  });

  it("backfills the head of a user written before the head was kept", async () => {
    const { user, raw } = await setup();
    const ids = await grow(user, 3);
    await raw(`update mmo_user set head_commit_id = null where id = 'ada'`);
    const next = committed(await user.decisions.apply({ action: "correct", supersedes: "counter", facts: ["after"], reason: "after" }));
    const log = await user.history.log();
    expect(log.find((commit) => commit.id === next)?.parentId).toBe(ids[ids.length - 1]);
    expect((await raw(`select head_commit_id from mmo_user where id = 'ada'`))[0]?.head_commit_id).toBe(next);
  });

  it("writes each decision in the transaction of the commit it caused", async () => {
    const { user, raw } = await setup();
    await grow(user, 4);
    await user.decisions.apply({ action: "drop", reason: "noise" });
    const rows = await raw(`
      select d.action, d.commit_id, c.id as found from mmo_decision d
      left join mmo_commit c on c.id = d.commit_id and c.user_id = d.user_id
      where d.user_id = 'ada' order by d.created_at`);
    expect(rows.map((row) => row.action)).toEqual(["store", "correct", "correct", "correct", "drop"]);
    for (const row of rows.slice(0, 4)) expect(row.found).toBe(row.commit_id);
    expect(rows[4]?.commit_id).toBeNull();
    const commits = await raw(`select count(*)::int as n from mmo_commit where user_id = 'ada'`);
    expect(Number(commits[0]?.n)).toBe(4);
  });
});

describe("embedding storage", () => {
  it("stores a large first embedding pass in batches and embeds nothing twice", async () => {
    const { db, raw } = await setup();
    let embedded = 0;
    const base = vectorModel() as Exclude<ReturnType<typeof vectorModel>, string>;
    const model = Object.assign(Object.create(base) as typeof base, {
      doEmbed: async (options: { values: string[] }) => {
        embedded += options.values.length;
        return (base.doEmbed as (o: { values: string[] }) => ReturnType<typeof base.doEmbed>)(options);
      },
    });
    const user = await createMemory({ db, models: { embedding: model } }).for("ada");
    for (let index = 0; index < 620; index += 1) {
      await user.decisions.apply({ action: "store", sector: "knowledge/facts/", fileId: `f${index}`, facts: [`fact ${index}`], reason: "seed" });
    }
    await user.search.embedding("fact");
    expect(embedded).toBe(620 + 1);
    expect(Number((await raw(`select count(*)::int as n from mmo_embedding where user_id = 'ada'`))[0]?.n)).toBe(620);
    await user.search.embedding("fact");
    expect(embedded).toBe(620 + 2);
  });
});
