import { afterAll, describe, expect, it } from "vitest";
import { closeAll, setup } from "./harness.ts";

afterAll(closeAll);

const call = { toolCallId: "1", messages: [], abortSignal: undefined as never };

describe("user isolation", () => {
  it("keeps two users apart on every read path", async () => {
    const { memory, user: ada } = await setup();
    await memory.users.create({ id: "bob", name: "Bob", timezone: "UTC", email: null });
    const bob = await memory.for("bob");

    // The same file id in the same sector, with different content.
    await ada.decisions.apply({
      action: "store",
      sector: "knowledge/preferences/",
      type: "preference",
      fileId: "dining",
      facts: ["Ada loves pasta."],
      aliases: ["pasta", "takeout"],
      reason: "ada",
    });
    await bob.decisions.apply({
      action: "store",
      sector: "knowledge/preferences/",
      type: "preference",
      fileId: "dining",
      facts: ["Bob loves sushi."],
      aliases: ["sushi", "takeout"],
      reason: "bob",
    });
    // A file only Ada has, so a list can be told apart.
    await ada.decisions.apply({
      action: "store",
      sector: "entities/people/",
      type: "person",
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
