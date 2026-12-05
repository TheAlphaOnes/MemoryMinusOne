import { afterAll, describe, expect, it } from "vitest";
import { failingModel, recordingModel, textModel } from "./fakes.ts";
import { closeAll, setup } from "./harness.ts";

afterAll(closeAll);

type User = Awaited<ReturnType<typeof setup>>["user"];

async function seed(user: User) {
  await user.decisions.apply({ action: "store", sector: "entities/people/", type: "person", fileId: "sam", facts: ["Owes 40.", "Lives in Pune."], reason: "person" });
  await user.decisions.apply({ action: "store", sector: "workstreams/active/", type: "workstream", fileId: "move", facts: ["The move."], reason: "work" });
  return (await user.history.log()).length;
}

const ops = (value: unknown) => textModel(JSON.stringify(value));

describe("dream output contract", () => {
  it("refuses the whole dream when one operation is malformed, and writes nothing", async () => {
    const { user } = await setup();
    const before = await seed(user);
    const model = ops([
      { op: "rewrite", id: "sam", facts: ["Owes 40."], reason: "valid on its own" },
      { op: "rewrite", id: "sam", facts: "Owes 40.", reason: "facts is a string" },
    ]);
    await expect(user.dream({ mode: "light", model })).rejects.toMatchObject({ code: "invalid_dream" });
    expect(await user.history.log()).toHaveLength(before);
    expect((await user.files.read("sam")).facts).toEqual(["Owes 40.", "Lives in Pune."]);
  });

  it("refuses an operation name it does not know", async () => {
    const { user } = await setup();
    const before = await seed(user);
    await expect(user.dream({ mode: "deep", model: ops([{ op: "merge", id: "sam", reason: "no such op" }]) })).rejects.toMatchObject({
      code: "invalid_dream",
    });
    expect(await user.history.log()).toHaveLength(before);
  });

  it("refuses the old per-intent names, which are one rewrite now", async () => {
    const { user } = await setup();
    const before = await seed(user);
    for (const op of ["shorten", "generalize", "redact", "correct"]) {
      await expect(user.dream({ mode: "deep", model: ops([{ op, id: "sam", facts: ["Owes 40."], reason: op }]) })).rejects.toMatchObject({
        code: "invalid_dream",
      });
    }
    expect(await user.history.log()).toHaveLength(before);
  });

  it("keeps drop and rollup to deep, and tells each mode what a rewrite may do", async () => {
    const { user } = await setup();
    await seed(user);
    const standard = await user.dream({ mode: "standard", model: ops([{ op: "drop", id: "sam", reason: "not in standard" }]) });
    expect(standard.rejected).toEqual([{ op: "drop", code: "invalid_dream" }]);
    const light = recordingModel("[]");
    await user.dream({ mode: "light", model: light.model });
    expect(light.prompts[0]).toContain("Keep rewrites small");
    const deep = recordingModel("[]");
    await user.dream({ mode: "deep", model: deep.model });
    expect(deep.prompts[0]).toContain("Allowed ops: move, rewrite, drop, rollup.");
  });

  it("refuses a reply that is not JSON, or not a list", async () => {
    const { user } = await setup();
    await seed(user);
    await expect(user.dream({ mode: "light", model: textModel("I would shorten sam.") })).rejects.toMatchObject({ code: "invalid_dream" });
    await expect(user.dream({ mode: "light", model: ops({ op: "drop", id: "sam", reason: "x" }) })).rejects.toMatchObject({ code: "invalid_dream" });
  });

  it("lets a provider failure through instead of calling it a bad dream", async () => {
    const { user } = await setup();
    await seed(user);
    await expect(user.dream({ mode: "light", model: failingModel() })).rejects.toThrow("provider unreachable");
  });

  it("tells the model the sectors and the operations its mode allows", async () => {
    const { user } = await setup();
    await seed(user);
    const { model, prompts } = recordingModel("[]");
    await user.dream({ mode: "light", model });
    expect(prompts[0]).toContain("workstreams/active/ (workstream)");
    expect(prompts[0]).toContain("Allowed ops: move, rewrite.");
    expect(prompts[0]).not.toContain("sessions/");
  });
});

describe("dream operations", () => {
  it("refuses a move from a file into itself", async () => {
    const { user } = await setup();
    const before = await seed(user);
    const result = await user.dream({
      mode: "light",
      model: ops([{ op: "move", fromId: "sam", fact: "Owes 40.", toId: "sam", toSector: "entities/people/", reason: "self" }]),
    });
    expect(result).toEqual({ committed: [], rejected: [{ op: "move", code: "invalid_dream" }] });
    expect(await user.history.log()).toHaveLength(before);
  });

  it("refuses to move a fact the source does not hold", async () => {
    const { user } = await setup();
    await seed(user);
    const result = await user.dream({
      mode: "light",
      model: ops([{ op: "move", fromId: "sam", fact: "Owes 400.", toId: "move", toSector: "workstreams/active/", reason: "typo" }]),
    });
    expect(result.rejected).toEqual([{ op: "move", code: "invalid_dream" }]);
  });

  it("does not relocate an existing destination into another sector", async () => {
    const { user } = await setup();
    await seed(user);
    const result = await user.dream({
      mode: "light",
      model: ops([{ op: "move", fromId: "sam", fact: "Owes 40.", toId: "move", toSector: "workstreams/completed/", reason: "wrong sector" }]),
    });
    expect(result.rejected).toEqual([{ op: "move", code: "invalid_dream" }]);
    expect((await user.files.read("move")).path).toBe("workstreams/active/");
  });

  it("keeps going after a rejected operation and reports both", async () => {
    const { user } = await setup();
    await seed(user);
    const result = await user.dream({
      mode: "light",
      model: ops([
        { op: "rewrite", id: "ghost", facts: ["x"], reason: "no such file" },
        { op: "rewrite", id: "sam", facts: ["Owes 40."], reason: "drop the city" },
      ]),
    });
    expect(result.rejected).toEqual([{ op: "rewrite", code: "unknown_file" }]);
    expect(result.committed.map((item) => item.op)).toEqual(["rewrite"]);
    expect((await user.files.read("sam")).facts).toEqual(["Owes 40."]);
  });

  it("rolls dailies into a weekly file that links them, and replaces an earlier rollup", async () => {
    const { user } = await setup();
    for (const day of ["mon", "tue"]) {
      await user.decisions.apply({ action: "store", sector: "timeline/daily/", type: "timeline", fileId: day, facts: [`Worked on ${day}.`], reason: "day" });
    }
    const first = await user.dream({
      mode: "deep",
      model: ops([{ op: "rollup", fromIds: ["mon", "tue"], toId: "week-40", facts: ["A working week."], reason: "roll up" }]),
    });
    expect(first.committed).toHaveLength(1);
    const week = await user.files.read("week-40");
    expect(week).toMatchObject({ path: "timeline/weekly/", kind: "timeline", links: ["mon", "tue"] });
    await expect(user.files.read("mon")).resolves.toMatchObject({ path: "timeline/daily/" });
    const second = await user.dream({
      mode: "deep",
      model: ops([{ op: "rollup", fromIds: ["mon"], toId: "week-40", facts: ["A shorter week."], reason: "redo" }]),
    });
    expect(second.committed).toHaveLength(1);
    expect((await user.files.read("week-40")).facts).toEqual(["A shorter week."]);
  });

  it("will not roll up over a file that is not a weekly timeline", async () => {
    const { user } = await setup();
    await seed(user);
    await user.decisions.apply({ action: "store", sector: "timeline/daily/", type: "timeline", fileId: "mon", facts: ["Mon."], reason: "day" });
    const result = await user.dream({
      mode: "deep",
      model: ops([{ op: "rollup", fromIds: ["mon"], toId: "sam", facts: ["Overwritten."], reason: "collides with a person" }]),
    });
    expect(result.rejected).toEqual([{ op: "rollup", code: "invalid_dream" }]);
    expect((await user.files.read("sam")).path).toBe("entities/people/");
  });

  it("drops a file from HEAD in deep mode and keeps it in history", async () => {
    const { user } = await setup();
    await seed(user);
    const result = await user.dream({ mode: "deep", model: ops([{ op: "drop", id: "sam", reason: "plan is over" }]) });
    await expect(user.files.read("sam")).rejects.toMatchObject({ code: "unknown_file" });
    const commit = (await user.history.log()).find((entry) => entry.id === result.committed[0]?.commitId);
    const before = await user.history.show(commit?.parentId ?? "", "sam");
    expect(before.files[0]?.facts).toContain("Owes 40.");
  });
});

describe("other model calls name their own failure", () => {
  it("reports a non-JSON recap as invalid_recap and a non-JSON page as invalid_profile", async () => {
    const { user } = await setup();
    await expect(
      user.sessions.compact({ sessionId: "s", messages: [{ role: "user", content: "hi" }], model: textModel("no json here") }),
    ).rejects.toMatchObject({ code: "invalid_recap" });
    await expect(user.profile.refresh({ model: textModel("no json here") })).rejects.toMatchObject({ code: "invalid_profile" });
  });
});
