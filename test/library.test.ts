import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createMemory, formulaDecisionPlugin, inspectMemoryTables } from "../src/index.ts";
import { parseMarkdown, renderMarkdown } from "../src/utilities/index.ts";
import { textModel, vectorModel } from "./fakes.ts";
import { closeAll, committed, setup, toolCall } from "./harness.ts";

afterAll(closeAll);

describe("tables", () => {
  it("creates only mmo_ tables and leaves a foreign table alone", async () => {
    const { raw, db, before } = await setup();
    expect(before.missing).toContain("mmo_user");
    expect(before.present).not.toContain("mmo_user");
    const after = await inspectMemoryTables(db);
    expect(after.missing).toEqual([]);
    const notes = await raw("select id from notes");
    expect(notes.map((row) => row.id)).toEqual(["keep"]);
  });

  it("refuses a user that is not there", async () => {
    const { memory } = await setup();
    await expect(memory.for("missing")).rejects.toMatchObject({ code: "unknown_user" });
    await expect(memory.users.create({ id: "ada", name: null, timezone: null, email: null })).rejects.toMatchObject({
      code: "user_exists",
    });
  });
});

describe("files and history", () => {
  it("round-trips markdown and keeps the previous revision", async () => {
    const file = {
      id: "dining",
      kind: "preference",
      aliases: ["food", "lunch", "takeout"],
      facts: ["**Pasta:** Loves pasta; stated on 2026-09-15."],
      links: ["maya"],
    };
    expect(parseMarkdown(renderMarkdown(file))).toEqual(file);

    const { user } = await setup();
    await user.decisions.apply({
      action: "store",
      sector: "entities/people/",
      fileId: "maya",
      facts: ["Partner."],
      aliases: ["my gf", "romantic partner"],
      reason: "known person",
    });
    const stored = await user.decisions.apply({
      action: "store",
      sector: "knowledge/preferences/",
      fileId: "dining",
      aliases: ["food", "lunch", "restaurants", "takeout", "delivery", "dining"],
      facts: ["**Pasta:** Loves pasta; stated on 2026-09-15."],
      links: ["maya"],
      reason: "likes pasta",
    });
    const read = await user.files.read("dining");
    expect(read.reliable).toBe(true);
    expect(parseMarkdown(read.markdown).aliases).toContain("takeout");
    const corrected = await user.decisions.apply({
      action: "correct",
      supersedes: "dining",
      facts: ["**Pasta:** Loves pasta; corrected on 2026-09-20."],
      reason: "dated correction",
    });
    const current = await user.files.read("dining");
    expect(current.facts[0]).toContain("2026-09-20");
    const previous = await user.history.show(committed(stored), "dining");
    expect(previous.files[0]?.facts[0]).toContain("2026-09-15");
    const diff = await user.history.diff(committed(corrected));
    expect(diff.changes[0]?.before?.facts[0]).toContain("2026-09-15");
    expect(diff.changes[0]?.after?.facts[0]).toContain("2026-09-20");
    await expect(user.decisions.apply({
      action: "store",
      sector: "knowledge/facts/",
      fileId: "orphan",
      facts: ["no"],
      links: ["missing"],
      reason: "bad link",
    })).rejects.toMatchObject({ code: "broken_link" });
  });
});

describe("lexical search", () => {
  it("matches the probe image and labels the section", async () => {
    const { user } = await setup();
    await user.decisions.apply({
      action: "store",
      sector: "entities/people/",
      fileId: "maya",
      facts: ["A person."],
      aliases: ["Maya", "my gf", "romantic partner"],
      reason: "person",
    });
    await user.decisions.apply({
      action: "store",
      sector: "knowledge/preferences/",
      fileId: "dining",
      facts: ["**Pasta:** Loves pasta; stated on 2026-09-15."],
      aliases: ["food", "lunch", "restaurants", "takeout", "delivery", "dining"],
      reason: "dining",
    });
    expect((await user.search.lexical("pasta"))[0]).toMatchObject({ fileId: "dining", section: "knowledge/preferences/", reliable: true });
    expect((await user.search.lexical("takeout"))[0]?.fileId).toBe("dining");
    expect(await user.search.lexical("Italian noodles I enjoy")).toEqual([]);
    expect(await user.search.lexical("pazta")).toEqual([]);
    expect((await user.search.lexical("my gf"))[0]?.fileId).toBe("maya");
    expect((await user.search.lexical("romantic partner"))[0]?.fileId).toBe("maya");
    await expect(user.search.lexical("   ")).rejects.toMatchObject({ code: "invalid_query" });
  });

  it("answers a natural question by the words it shares with a file, rarest words first", async () => {
    const { user } = await setup();
    const facts: Array<[string, string]> = [
      ["degree", "I graduated with a degree in Business Administration in 2023."],
      ["commute", "My commute to work is about 45 minutes by train."],
      ["gym", "I go to the gym before work on weekdays."],
      ["dinner", "I had dinner with my sister on Friday."],
    ];
    for (const [fileId, fact] of facts) {
      await user.decisions.apply({ action: "store", sector: "knowledge/facts/", fileId, facts: [fact], reason: "seed" });
    }
    // Every word of the question used to be required, so this returned nothing.
    const hits = await user.search.lexical("What degree did I graduate with?");
    expect(hits.map((hit) => hit.fileId)).toEqual(["degree"]);
    const work = await user.search.lexical("How long is my commute to work?");
    expect(work[0]?.fileId).toBe("commute");
    expect(work.map((hit) => hit.fileId)).toContain("gym");
    expect(work[0]?.score).toBe(0.25);
    expect(work[1]?.score).toBeLessThan(0.25);
    // A question made only of stopwords shares nothing worth matching.
    expect(await user.search.lexical("what did I do")).toEqual([]);
    // An exact alias still outranks any word match.
    await user.decisions.apply({ action: "store", sector: "knowledge/facts/", fileId: "train-pass", facts: ["Monthly pass."], aliases: ["work"], reason: "seed" });
    expect((await user.search.lexical("work"))[0]).toMatchObject({ fileId: "train-pass", score: 0.75 });
  });
});

describe("tools", () => {
  it("exposes nine read-only tools", async () => {
    const { user } = await setup();
    await user.decisions.apply({
      action: "store",
      sector: "knowledge/preferences/",
      fileId: "dining",
      facts: ["Loves pasta."],
      aliases: ["takeout"],
      reason: "seed",
    });
    const before = (await user.history.log()).length;
    const tools = user.tools();
    expect(Object.keys(tools).sort()).toEqual(["diff", "grep", "list", "log", "read", "sessions", "show", "todo_list", "todo_read"]);
    const grep = await tools.grep?.execute?.({ query: "pasta" }, toolCall);
    expect(Array.isArray(grep) && grep[0]?.fileId).toBe("dining");
    // A hit carries its text, so the model need not read every hit to judge it.
    expect(Array.isArray(grep) && grep[0]?.text).toBe("Loves pasta.");
    expect((await user.history.log()).length).toBe(before);
    const empty = await tools.grep?.execute?.({ query: "" }, toolCall);
    expect(empty).toEqual({ error: "invalid_query" });
  });

  it("adds a search tool only when an embedding model was given", async () => {
    const { db } = await setup();
    const withModel = await createMemory({ db, models: { embedding: vectorModel() } }).for("ada");
    await withModel.decisions.apply({
      action: "store",
      sector: "knowledge/preferences/",
      fileId: "food",
      facts: ["Loves pasta."],
      aliases: [],
      reason: "seed",
    });
    const tools = withModel.tools();
    // "Italian noodles" shares no word with the file, so only the meaning finds it.
    const hits = await tools.search?.execute?.({ query: "Italian noodles I enjoy" }, toolCall);
    expect(Array.isArray(hits) && hits[0]).toMatchObject({ fileId: "food", text: "Loves pasta." });

    const without = await createMemory({ db }).for("ada");
    expect(without.tools().search).toBeUndefined();
  });
});

describe("decision", () => {
  it("files pasta with a formula and does not write on drop", async () => {
    const { user } = await setup();
    const plugin = formulaDecisionPlugin([
      {
        test: (input) => input.text.toLowerCase().includes("pasta"),
        ticket: {
          action: "store",
          sector: "knowledge/preferences",
          title: "Dining",
          facts: ["Loves pasta."],
          aliases: ["pasta", "takeout"],
          reason: "stated preference",
        },
      },
    ]);
    const ticket = await user.decisions.decide({ source: "turn", text: "I love pasta" }, { plugin });
    expect(ticket.action).toBe("store");
    expect((await user.history.log()).length).toBe(0);
    await user.decisions.apply(ticket);
    expect((await user.files.read("dining")).path).toBe("knowledge/preferences/");
    const dropped = await user.decisions.decide(
      { source: "turn", text: "hello" },
      { plugin },
    );
    expect(dropped.action).toBe("defer");
    await user.decisions.apply({ action: "drop", reason: "not worth keeping" });
    expect((await user.history.log()).length).toBe(1);
    await expect(
      user.decisions.apply({ action: "store", sector: "sessions/", facts: ["no"], reason: "no" }),
    ).rejects.toMatchObject({ code: "invalid_ticket" });
    const model = textModel(JSON.stringify({ action: "drop", reason: "model said no" }));
    const fromModel = await user.decisions.decide({ source: "turn", text: "noise" }, { model, plugin: (await import("../src/index.ts")).llmDecisionPlugin() });
    expect(fromModel).toMatchObject({ action: "drop", reason: "model said no" });
  });
});

describe("sessions, profile, todos, context", () => {
  it("keeps a session out of history and assembles five blocks", async () => {
    const { user } = await setup();
    expect(await user.files.list("sessions")).toEqual([]);
    const model = textModel(JSON.stringify({
      anchors: ["dinner"],
      openLoops: ["order pasta"],
      identifiers: ["2026-09-19"],
      completed: ["asked"],
    }));
    await user.sessions.compact({ sessionId: "chat-1", messages: [{ role: "user", content: "pasta tonight" }], model });
    expect(await user.files.list("sessions")).toEqual([{ type: "file", id: "chat-1", path: "sessions/", kind: "session", reliable: false }]);
    expect((await user.history.log()).length).toBe(0);
    expect(await user.history.show).toBeTypeOf("function");
    await user.profile.setIdentity({ name: "Ada", timezone: "Asia/Kolkata", email: "ada@example.com" });
    const page = textModel(JSON.stringify({ life: "Builds software.", autonomy: "Ask before sending.", voice: "Short." }));
    await user.profile.refresh({ model: page });
    await user.todos.add({ title: "Buy pasta", owner: "user", body: "The shop on the corner." });
    const packet = await user.context.assemble({ sessionId: "chat-1" });
    expect(packet.identity.name).toBe("Ada");
    expect(packet.onePager.generatedAt).toEqual(expect.any(String));
    expect(packet.onePager.life).toBe("Builds software.");
    expect(packet.todos[0]).toEqual({ id: expect.any(String), owner: "user", title: "Buy pasta", status: "pending" });
    expect(packet.todos[0]).not.toHaveProperty("body");
    expect(packet.recap.anchors).toEqual(["dinner"]);
    expect(packet.sessionId).toBe("chat-1");
    const empty = await user.context.assemble({ sessionId: "new" });
    expect(empty.recap.writtenAt).toBeNull();
    expect(empty.recap.anchors).toEqual([]);
  });
});

describe("embeddings", () => {
  it("ranks italian noodles only on the embedding channel", async () => {
    const { db } = await setup();
    const memory = createMemory({ db, models: { embedding: vectorModel() } });
    const user = await memory.for("ada");
    await user.decisions.apply({
      action: "store",
      sector: "knowledge/preferences/",
      fileId: "dining",
      facts: ["Loves pasta."],
      aliases: ["takeout", "dining"],
      reason: "dining",
    });
    expect(await user.search.lexical("Italian noodles I enjoy")).toEqual([]);
    await expect(user.search.embedding("Italian noodles I enjoy", { model: undefined })).resolves.toBeDefined();
    const hits = await user.search.embedding("Italian noodles I enjoy");
    expect(hits[0]?.fileId).toBe("dining");
    const combined = await user.search.combined("Italian noodles I enjoy");
    expect(combined[0]?.fileId).toBe("dining");
    const bare = createMemory({ db });
    const other = await bare.for("ada");
    await expect(other.search.combined("pasta")).rejects.toMatchObject({ code: "embedding_required" });
  });
});

describe("dreaming", () => {
  it("moves a fact, and rewrites to generalize, redact, and correct, through commits", async () => {
    const { user } = await setup();
    await user.decisions.apply({
      action: "store",
      sector: "entities/people/",
      fileId: "sam",
      facts: ["Pending transfer of 40."],
      reason: "person",
    });
    await user.decisions.apply({
      action: "store",
      sector: "workstreams/active/",
      fileId: "move",
      facts: ["The move."],
      reason: "work",
    });
    const light = textModel(JSON.stringify([
      { op: "move", fromId: "sam", fact: "Pending transfer of 40.", toId: "move", toSector: "workstreams/active/", reason: "Moved pending transfer detail from a person record to a workstream" },
      { op: "drop", id: "sam", reason: "drop is deep only" },
    ]));
    const moved = await user.dream({ mode: "light", model: light });
    expect(moved.committed.map((item) => item.op)).toEqual(["move"]);
    expect(moved.rejected[0]?.op).toBe("drop");
    expect((await user.files.read("sam")).facts).not.toContain("Pending transfer of 40.");
    expect((await user.files.read("move")).facts).toContain("Pending transfer of 40.");
    const parent = (await user.history.log())[0];
    expect(parent).toBeDefined();
    const oldSam = await user.history.show(parent!.parentId ?? "", "sam");
    expect(oldSam.files[0]?.facts).toContain("Pending transfer of 40.");

    await user.decisions.apply({
      action: "store",
      sector: "knowledge/facts/",
      fileId: "story",
      facts: ["A long story about one dinner that should become a trait."],
      reason: "story",
    });
    const standard = textModel(JSON.stringify([
      { op: "rewrite", id: "story", facts: ["Prefers long dinners."], reason: "Compressed narrative and generalized a behavioral example" },
    ]));
    await user.dream({ mode: "standard", model: standard });
    expect((await user.files.read("story")).facts).toEqual(["Prefers long dinners."]);

    await user.decisions.apply({
      action: "store",
      sector: "knowledge/facts/",
      fileId: "code",
      facts: ["The gate code is 1234."],
      reason: "secret",
    });
    const redact = textModel(JSON.stringify([
      { op: "rewrite", id: "code", facts: ["Had a one-time gate code."], reason: "Replaced literal one-time codes with generic wording" },
    ]));
    const redacted = await user.dream({ mode: "light", model: redact });
    expect((await user.files.read("code")).facts.join(" ")).not.toContain("1234");
    const secretBefore = await user.history.show(redacted.committed[0] ? (await user.history.log()).find((commit) => commit.id === redacted.committed[0]?.commitId)?.parentId ?? "" : "", "code");
    expect(secretBefore.files[0]?.facts.join(" ")).toContain("1234");

    await user.decisions.apply({
      action: "store",
      sector: "knowledge/facts/",
      fileId: "fee",
      facts: ["The travel fee was refunded."],
      reason: "claim",
    });
    const correct = textModel(JSON.stringify([
      { op: "rewrite", id: "fee", facts: ["The travel fee was not refunded; corrected on 2026-09-21."], reason: "Replaced a travel-fee claim with corrective wording" },
    ]));
    const fixed = await user.dream({ mode: "standard", model: correct });
    expect((await user.files.read("fee")).facts[0]).toContain("2026-09-21");
    const claim = (await user.history.log()).find((commit) => commit.id === fixed.committed[0]?.commitId);
    const previous = await user.history.show(claim?.parentId ?? "", "fee");
    expect(previous.files[0]?.facts[0]).toContain("refunded");
  });
});

describe("boundaries", () => {
  it("imports drizzle only from the adapter", () => {
    const root = join(import.meta.dirname, "../src");
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir)) {
        const path = join(dir, entry);
        if (statSync(path).isDirectory()) walk(path);
        else if (path.endsWith(".ts")) files.push(path);
      }
    };
    walk(root);
    const offenders = files.filter((path) => {
      if (path.includes(`${join("src", "adapter")}`)) return false;
      return readFileSync(path, "utf8").includes("drizzle-orm");
    });
    expect(offenders).toEqual([]);
  });
});
