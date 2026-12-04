import { afterAll, describe, expect, it } from "vitest";
import type { MemoryDatabase } from "../src/adapter/index.ts";
import { createMemory, inspectMemoryTables, memoryIndexNames } from "../src/index.ts";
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
  await user.decisions.apply({ action: "store", sector: "knowledge/facts/", type: "fact", fileId: "counter", facts: ["0"], reason: "start" });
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
    await user.decisions.apply({ action: "store", sector: "knowledge/facts/", type: "fact", fileId: "other", facts: ["Unrelated."], reason: "other file" });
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
