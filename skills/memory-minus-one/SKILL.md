---
name: memory-minus-one
description: Add long-term, per-user memory to an AI agent with the TypeScript library memory-minus-one (Postgres + Drizzle + AI SDK). Use when storing, searching, correcting or auditing user memories, building a context packet for a prompt, or giving an agent read-only memory tools.
---

# Memory Minus One

`memory-minus-one` keeps a versioned tree of memory files per user in the Postgres database the app already runs (tables prefixed `mmo_`). Every change is a commit you can `log`, `show` and `diff`. There is no hosted service, vector store, background job or provider SDK in the package.

Core facts to keep in mind:

- Your code writes memory. The agent only reads. `user.tools()` has no write tool.
- Writing is two explicit steps: `decisions.decide` returns a ticket (writes nothing), `decisions.apply` commits it.
- Nothing runs on its own. Dreaming, compaction, profile refresh and embedding happen only inside calls you make.
- Every call is scoped to one user through a handle from `memory.for(userId)`.

## Install

```bash
pnpm add memory-minus-one drizzle-orm ai
pnpm add postgres            # or pg, or @electric-sql/pglite for tests
```

`drizzle-orm` (^0.45) and `ai` (^7) are peer dependencies; the package uses your copies. Node 20 or later. You also need an AI SDK model package (for example `@ai-sdk/openai`) if you use LLM or embedding features.

## Minimal setup

```ts
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { createMemory, ensureMemoryTables } from "memory-minus-one";

const db = drizzle(postgres(process.env.DATABASE_URL!));
await ensureMemoryTables(db); // creates missing mmo_ tables; safe on every boot

const memory = createMemory({
  db,
  models: { language, embedding }, // both optional; AI SDK model objects
  // decision: a DecisionPlugin, needed for decisions.decide
  // search: { embeddingMaxChars: 5000 },
});

await memory.users.create({ id: "ada", name: "Ada", timezone: "Europe/Lisbon", email: null });
const user = await memory.for("ada"); // throws unknown_user if never created
```

`ensureMemoryTables` only touches `mmo_` tables. `inspectMemoryTables(db)` reports what is missing and writes nothing.

## Store what a user said

Either build a ticket yourself, or let a plugin write it, then apply.

```ts
// Direct ticket
await user.decisions.apply({
  action: "store",
  sector: "knowledge/preferences/",
  fileId: "dining",
  facts: ["Loves pasta; said on 2026-09-15."],
  aliases: ["pasta", "takeout", "dinner"],
  reason: "stated a food preference",
});

// Plugin-written ticket (plugin set in createMemory or passed per call)
if (user.decisions.screen(text).keep) {                    // free, no model
  const ticket = await user.decisions.decide({ source: "turn", text, sessionId });
  await user.decisions.apply(ticket);                      // store/correct: one commit; drop/defer: none
}
```

Plugins: `formulaDecisionPlugin([{ test, ticket }])` (rules, no model), `llmDecisionPlugin()` (needs a language model), `systemOneDecisionPlugin(options?)` (small decision model over HTTP, default local Ollama). Without any plugin, `decide` throws `plugin_required`.

`aliases` are what keyword search matches, so put the words a later query might use. `store` refuses an existing id with `file_exists`. Sector is one of the ten durable sectors (see `durableSectors`); `sessions/` is refused.

## Search

```ts
await user.search.lexical("takeout", { limit: 5 });        // no model
await user.search.embedding("Italian noodles I enjoy");   // needs embedding model
await user.search.combined("pasta", { weights: { lexical: 0.5, embedding: 0.5 } });
// each hit: { fileId, section, kind, reliable, score, lexical?, embedding? }
```

Lexical ranks exact id, exact alias, sector name, then shared words (BM25, no stemming). It misses paraphrases. `embedding` and `combined` throw `embedding_required` if no model was given to `createMemory` or the call; they never fall back to keywords. Hits from `sessions/` have `reliable: false`; pass `includeUnreliable: false` to drop them.

## Read files, history, diff

```ts
await user.files.list("knowledge/preferences");   // or no path: sectors then files
const file = await user.files.read("dining");     // { id, path, kind, aliases, facts, links, reliable, markdown }

const log = await user.history.log();             // newest first: { id, parentId, actor, message, createdAt, fileIds }
await user.history.show(log[0].id, "dining");     // the file as of that commit
await user.history.diff(log[0].id);               // { commit, changes: [{ fileId, before, after }] }
```

## Correct a memory

A correction is a `correct` ticket naming the file in `supersedes`. `facts` is the complete new list, not an addition. Omitted `aliases`, `links` and `sector` keep their current values. The old wording stays readable through `history.show` on the parent commit.

```ts
await user.decisions.apply({
  action: "correct",
  supersedes: "dining",
  facts: ["Vegetarian since 2026-11; no longer eats pasta with meat."],
  reason: "user said they went vegetarian",
});
```

## Assemble context for a prompt

```ts
const packet = await user.context.assemble({ sessionId: "chat-42" }); // no model call
// { identity, onePager, todos, recap, sessionId }
```

Render it into your system prompt yourself. The one-pager is empty until `user.profile.refresh({ model })` has run. The conversation messages stay in your app.

## Give an agent read-only tools

```ts
import { generateText, stepCountIs } from "ai";

await generateText({
  model, system: `What you know:\n${JSON.stringify(packet)}`,
  prompt, tools: user.tools(), stopWhen: stepCountIs(5),
});
```

Tools: `list`, `read`, `grep`, `log`, `show`, `diff`, `todo_list`, `todo_read`, `sessions`, plus `search` (combined) only when `createMemory` got an embedding model. A refused read returns `{ error: code }` instead of throwing.

## Sessions, dreaming, profile, todos

```ts
await user.sessions.compact({ sessionId, messages: [{ id: "m1", role: "user", content }] }); // needs language model; recap only, never a commit
await user.dream({ mode: "standard" });  // "light" | "standard" | "deep"; needs language model; one commit per operation
await user.profile.refresh();            // regenerates the one-pager cache
await user.todos.add({ title: "Book the dentist", owner: "user" });
```

Give messages ids so compacting the same chat again does not duplicate them. `dream` returns `{ committed, rejected }`.

## Rules of thumb and common mistakes

- Embedding search needs an embedding model; `lexical` and `grep` do not. Do not assume a fallback.
- Only the first `embeddingMaxChars` characters of a file (default 5000) are embedded; lexical sees the whole file. Vectors are computed on the first search after a change, so a commit never waits on an embedding provider.
- Nothing is automatic: call `decide`/`apply`, `compact`, `dream` and `refresh` yourself, for example after a turn or on a schedule you own.
- `decide` and `dream` need a model or plugin: `plugin_required`, `model_required`. Per-call `model` overrides `models.language`.
- Use `correct` to change a file, not `store`. Never edit rows in `mmo_` tables directly; history is insert-only.
- Do not file chat recaps as facts: tickets aimed at `sessions/` are refused with `invalid_ticket`.
- Branch on `MemoryError.code` (`import { MemoryError } from "memory-minus-one"`), not on the message.
- `memory.users.delete(id)` erases a user and all their history in one transaction.
- Do not import from `memory-minus-one/src/...`; use the package root only.

## References

- `references/api.md`: every export and handle method with signatures and return shapes.
- `references/recipes.md`: end-to-end recipes (chat agent, memory tools, corrections, history, nightly dream).
