import { afterAll, describe, expect, it } from "vitest";
import { newId } from "../src/utilities/index.ts";
import { closeAll, setup } from "./harness.ts";

afterAll(closeAll);

const hex128 = /^[0-9a-f]{32}$/;

describe("ids", () => {
  it("are 128 random bits as hex", () => {
    const ids = Array.from({ length: 10_000 }, newId);
    expect(ids.every((id) => hex128.test(id))).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("are used for commits, revisions, decisions, and todos", async () => {
    const { user, raw } = await setup();
    const written = await user.decisions.apply({
      action: "store",
      sector: "knowledge/facts/",
      type: "fact",
      fileId: "sky",
      facts: ["The sky is blue."],
      reason: "fact",
    });
    expect(written.commitId).toMatch(hex128);
    const [revision] = await raw("select revision_id from mmo_file_revision");
    expect(String(revision?.revision_id)).toMatch(hex128);
    const [decision] = await raw("select id from mmo_decision");
    expect(String(decision?.id)).toMatch(hex128);
    const todo = await user.todos.add({ title: "Check the sky", owner: "user" });
    expect(todo.id).toMatch(hex128);
  });
});
