import { afterAll, describe, expect, it } from "vitest";
import { MemoryError, llmDecisionPlugin, type DecisionPlugin, type DecisionTicket } from "../src/index.ts";
import type { MemoryPort } from "../src/port/index.ts";
import { parseTicket } from "../src/utilities/index.ts";
import { createVersioning } from "../src/versioning/index.ts";
import { textModel } from "./fakes.ts";
import { closeAll, setup } from "./harness.ts";

afterAll(closeAll);

const store = {
  action: "store",
  sector: "knowledge/preferences/",
  fileId: "dining",
  facts: ["Likes pasta."],
  reason: "stated preference",
};

function codeOf(run: () => unknown): string | null {
  try {
    run();
    return null;
  } catch (error) {
    return error instanceof MemoryError ? error.code : "not a MemoryError";
  }
}

describe("parseTicket", () => {
  it("accepts a well-formed ticket of each action", () => {
    expect(parseTicket(store)).toMatchObject({ action: "store", facts: ["Likes pasta."] });
    expect(parseTicket({ action: "correct", supersedes: "dining", facts: ["x"], reason: "r" }).action).toBe("correct");
    expect(parseTicket({ action: "drop", reason: "noise" })).toEqual({ action: "drop", reason: "noise" });
    expect(parseTicket({ action: "defer", reason: "unsure" })).toEqual({ action: "defer", reason: "unsure" });
  });

  it("refuses list fields that are not lists of non-empty strings", () => {
    expect(codeOf(() => parseTicket({ ...store, facts: "Likes pasta." }))).toBe("invalid_ticket");
    expect(codeOf(() => parseTicket({ ...store, facts: [42] }))).toBe("invalid_ticket");
    expect(codeOf(() => parseTicket({ ...store, facts: ["  "] }))).toBe("invalid_ticket");
    expect(codeOf(() => parseTicket({ ...store, aliases: "pasta" }))).toBe("invalid_ticket");
    expect(codeOf(() => parseTicket({ ...store, links: [{ id: "maya" }] }))).toBe("invalid_ticket");
  });

  it("refuses an unknown action, an unknown kind, a missing reason, and a correction with no target", () => {
    expect(codeOf(() => parseTicket({ ...store, action: "upsert" }))).toBe("invalid_ticket");
    expect(codeOf(() => parseTicket({ ...store, reason: "" }))).toBe("invalid_ticket");
    expect(codeOf(() => parseTicket({ action: "correct", facts: ["x"], reason: "r" }))).toBe("invalid_ticket");
    expect(codeOf(() => parseTicket(null))).toBe("invalid_ticket");
    expect(codeOf(() => parseTicket([store]))).toBe("invalid_ticket");
  });

  it("reads null as not given and drops keys it does not know", () => {
    const parsed = parseTicket({ ...store, supersedes: null, title: null, links: null, confidence: 0.9 });
    expect(parsed).not.toHaveProperty("supersedes");
    expect(parsed).not.toHaveProperty("links");
    expect(parsed).not.toHaveProperty("confidence");
  });

  it("drops a type key from an older caller, since the sector fixes the kind", () => {
    expect(parseTicket({ ...store, type: "person" })).not.toHaveProperty("type");
  });

  it("trims the text it keeps", () => {
    const parsed = parseTicket({ ...store, facts: ["  Likes pasta.  "], reason: " r " });
    expect(parsed).toMatchObject({ facts: ["Likes pasta."], reason: "r" });
  });
});

describe("commit guard", () => {
  it("refuses a file whose fields are not string lists before touching the port", async () => {
    const port = new Proxy({} as MemoryPort, {
      get: () => () => {
        throw new Error("the port must not be reached");
      },
    });
    const versioning = createVersioning(port);
    const file = { fileId: "dining", path: "knowledge/preferences/", kind: "preference", aliases: [], links: [], removed: false };
    await expect(
      versioning.commit({ userId: "ada", actor: "dream", message: "m", files: [{ ...file, facts: "x" as unknown as string[] }] }),
    ).rejects.toMatchObject({ code: "invalid_file" });
    await expect(
      versioning.commit({ userId: "ada", actor: "dream", message: "m", files: [{ ...file, fileId: " ", facts: ["x"] }] }),
    ).rejects.toMatchObject({ code: "invalid_file" });
  });
});

describe("malformed tickets end to end", () => {
  it("rejects a model ticket whose facts are a string, and the tree stays readable", async () => {
    const { user } = await setup();
    const model = textModel(JSON.stringify({ ...store, facts: "Likes pasta" }));
    await expect(
      user.decisions.decide({ source: "turn", text: "I like pasta" }, { model, plugin: llmDecisionPlugin() }),
    ).rejects.toMatchObject({ code: "invalid_ticket" });
    expect(await user.history.log()).toEqual([]);
    await expect(user.search.lexical("pasta")).resolves.toEqual([]);
    await expect(user.files.list()).resolves.toBeInstanceOf(Array);
  });

  it("does not trust a third-party plugin's types", async () => {
    const { user } = await setup();
    const plugin: DecisionPlugin = {
      async decide() {
        return { ...store, aliases: "pasta" } as unknown as DecisionTicket;
      },
    };
    await expect(user.decisions.decide({ source: "turn", text: "pasta" }, { plugin })).rejects.toMatchObject({
      code: "invalid_ticket",
    });
  });

  it("refuses a malformed ticket passed straight to apply and writes nothing", async () => {
    const { user } = await setup();
    await expect(user.decisions.apply({ ...store, facts: "Likes pasta" } as unknown as DecisionTicket)).rejects.toMatchObject({
      code: "invalid_ticket",
    });
    expect(await user.history.log()).toEqual([]);
    await expect(user.files.list("knowledge/preferences")).resolves.toEqual([]);
  });

  it("accepts a model ticket that fills unused keys with null", async () => {
    const { user } = await setup();
    const model = textModel(JSON.stringify({ ...store, supersedes: null, links: null, title: null }));
    const ticket = await user.decisions.decide({ source: "turn", text: "I like pasta" }, { model, plugin: llmDecisionPlugin() });
    await user.decisions.apply(ticket);
    expect((await user.files.read("dining")).facts).toEqual(["Likes pasta."]);
  });
});
