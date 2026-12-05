import { afterAll, describe, expect, it } from "vitest";
import { memoryTableNames } from "../src/index.ts";
import { closeAll, setup, toolCall as call } from "./harness.ts";

afterAll(closeAll);


describe("user isolation", () => {
  it("keeps two users apart on every read path", async () => {
    const { memory, user: ada } = await setup();
    await memory.users.create({ id: "bob", name: "Bob", timezone: "UTC", email: null });
    const bob = await memory.for("bob");

    // The same file id in the same sector, with different content.
    await ada.decisions.apply({
      action: "store",
      sector: "knowledge/preferences/",
      fileId: "dining",
      facts: ["Ada loves pasta."],
      aliases: ["pasta", "takeout"],
      reason: "ada",
    });
    await bob.decisions.apply({
      action: "store",
      sector: "knowledge/preferences/",
      fileId: "dining",
      facts: ["Bob loves sushi."],
      aliases: ["sushi", "takeout"],
      reason: "bob",
    });
    // A file only Ada has, so a list can be told apart.
    await ada.decisions.apply({
      action: "store",
      sector: "entities/people/",
      fileId: "maya",
      facts: ["Ada's partner."],
      aliases: ["maya"],
      reason: "ada",
    });

    // files.read
    expect((await ada.files.read("dining")).facts).toEqual(["Ada loves pasta."]);
    expect((await bob.files.read("dining")).facts).toEqual(["Bob loves sushi."]);
    await expect(bob.files.read("maya")).rejects.toMatchObject({ code: "unknown_file" });

    // files.list
    const bobIds = (await bob.files.list()).flatMap((entry) => ("id" in entry ? [entry.id] : []));
    expect(bobIds).toEqual(["dining"]);

    // search, both directions
    expect((await ada.search.lexical("pasta"))[0]?.fileId).toBe("dining");
    expect(await ada.search.lexical("sushi")).toEqual([]);
    expect((await bob.search.lexical("sushi"))[0]?.fileId).toBe("dining");
    expect(await bob.search.lexical("pasta")).toEqual([]);
    expect(await bob.search.lexical("maya")).toEqual([]);

    // history
    const adaLog = await ada.history.log();
    const bobLog = await bob.history.log();
    expect(adaLog).toHaveLength(2);
    expect(bobLog).toHaveLength(1);
    expect(adaLog.map((commit) => commit.id)).not.toContain(bobLog[0]?.id);
    await expect(ada.history.show(bobLog[0]!.id)).rejects.toMatchObject({ code: "unknown_commit" });
    await expect(bob.history.show(adaLog[0]!.id)).rejects.toMatchObject({ code: "unknown_commit" });

    // tools
    const bobGrep = await bob.tools().grep?.execute?.({ query: "pasta" }, call);
    expect(bobGrep).toEqual([]);
    const adaGrep = await ada.tools().grep?.execute?.({ query: "pasta" }, call);
    expect(Array.isArray(adaGrep) && adaGrep[0]?.fileId).toBe("dining");
    const bobList = await bob.tools().list?.execute?.({}, call);
    expect(JSON.stringify(bobList)).not.toContain("maya");

    // context
    const bobPacket = await bob.context.assemble({ sessionId: "bob-chat" });
    expect(bobPacket.identity.name).toBe("Bob");
    const adaPacket = await ada.context.assemble({ sessionId: "ada-chat" });
    expect(adaPacket.identity.name).toBe("Ada");
  });
});

describe("deleting a user", () => {
  it("erases every row the user owns and leaves other users alone", async () => {
    const { memory, user, raw } = await setup();
    await user.decisions.apply({ action: "store", sector: "knowledge/preferences/", fileId: "dining", facts: ["Loves pasta."], reason: "seed" });
    await user.decisions.apply({ action: "correct", supersedes: "dining", facts: ["Loves pasta; corrected."], reason: "fix" });
    await user.decisions.apply({ action: "drop", reason: "noise" });
    await user.todos.add({ title: "Buy pasta", owner: "user" });
    await memory.users.create({ id: "bob", name: "Bob", timezone: null, email: null });
    const bob = await memory.for("bob");
    await bob.decisions.apply({ action: "store", sector: "knowledge/facts/", fileId: "sky", facts: ["Blue."], reason: "seed" });

    await memory.users.delete("ada");

    for (const table of memoryTableNames) {
      const column = table === "mmo_user" ? "id" : "user_id";
      const rows = await raw(`select count(*)::int as n from ${table} where ${column} = 'ada'`);
      expect(Number(rows[0]?.n), table).toBe(0);
    }
    await expect(memory.for("ada")).rejects.toMatchObject({ code: "unknown_user" });
    expect((await bob.files.read("sky")).facts).toEqual(["Blue."]);
    await expect(memory.users.delete("ada")).rejects.toMatchObject({ code: "unknown_user" });
    await memory.users.create({ id: "ada", name: "Ada", timezone: null, email: null });
    expect(await (await memory.for("ada")).history.log()).toEqual([]);
  });
});
