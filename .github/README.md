# Memory Minus One

**Long-term memory for AI agents, stored in the Postgres database you already run, with a full version history of everything the agent knows.**

[![CI](https://github.com/TheAlphaOnes/MemoryMinusOne/actions/workflows/ci.yml/badge.svg)](https://github.com/TheAlphaOnes/MemoryMinusOne/actions/workflows/ci.yml)
![License: PolyForm Shield 1.0.0](https://img.shields.io/badge/license-PolyForm%20Shield%201.0.0-blue)

Memory Minus One gives every user of your agent a small tree of memory files: the people in their life, what they like, what they decided, what they are working on. The tree lives in your database next to your own tables. Every change to it is a commit you can `log`, `show`, and `diff`, so you can always see what the agent knew, when it learned it, and who changed it.

You bring a [Drizzle](https://orm.drizzle.team) database and, when a call needs one, an [AI SDK](https://ai-sdk.dev) model. There is no hosted service, no extra database, no vector store to run, and no provider SDK inside the package.

```ts
const memory = createMemory({ db });
const user = await memory.for("ada");

const hits = await user.search.lexical("takeout");
// [{ fileId: "dining", section: "knowledge/preferences/", kind: "preference", reliable: true, score: 0.75, ... }]
```

## Why it is built this way

- **Your database, your data.** Memory is rows in `mmo_`-prefixed tables in your Postgres. `ensureMemoryTables` creates them and never touches anything else. Back it up, query it, and delete it the way you already do.
- **History you can audit.** Memory is a versioned tree with git's vocabulary (commits, `log`, `show`, `diff`) and without git. A correction is a new commit. The wrong claim stays in history, so you can explain why the agent once believed it.
- **The agent reads; your code writes.** The nine tools you hand the model can list, read, search, inspect history, and look back through past chats. None of them can write. New memory goes through an explicit decision step you control, so a prompt injection cannot quietly rewrite what the agent knows.
- **Model output is checked before it is stored.** Every ticket, dream operation, and recap a model returns is parsed against a schema. A malformed answer is refused with a typed error, and nothing is written.
- **Search that works without a model.** Keyword search over ids, aliases, sectors, and facts runs on plain SQL. Embedding search is optional and needs no vector index. A combined search merges the two with weights you choose.
- **Any model, or none.** Pass any AI SDK language or embedding model. Filing memory can use rules with no model at all, an LLM, or laya, a small local decision model served by Ollama.
- **Nothing runs behind your back.** No timers and no background jobs. Compaction, consolidation, and filing happen when your application calls them.
- **Users never mix.** Every query is scoped to one user id, and a test asserts that every read path keeps two users apart.

## Install

```bash
pnpm add memory-minus-one drizzle-orm ai
```

`drizzle-orm` and `ai` are peer dependencies: you pass the library your own Drizzle database and AI SDK models, so it uses the copies your application already has.

It is tested on Node 24 with Postgres 17, and with PGlite (in-process Postgres), which is handy for tests and prototypes.

## Quick start

```ts
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { createMemory, ensureMemoryTables, formulaDecisionPlugin } from "memory-minus-one";

const db = drizzle(postgres(process.env.DATABASE_URL ?? ""));
await ensureMemoryTables(db); // creates the mmo_ tables once; safe to call on every boot

const memory = createMemory({
  db,
  // A rule-based plugin files memory without any model.
  decision: formulaDecisionPlugin([
    {
      test: (input) => /\bpasta\b/i.test(input.text),
      ticket: {
        action: "store",
        sector: "knowledge/preferences/",
        fileId: "dining",
        facts: ["Loves pasta."],
        aliases: ["pasta", "takeout", "dinner"],
        reason: "stated a food preference",
      },
    },
  ]),
});

await memory.users.create({ id: "ada", name: "Ada", timezone: "Europe/Lisbon", email: null });
const user = await memory.for("ada");

// Your app decides a turn is worth keeping, then applies the ticket: one commit.
const ticket = await user.decisions.decide({ source: "turn", text: "I love pasta, get me some tonight" });
await user.decisions.apply(ticket);

await user.search.lexical("takeout"); // finds "dining" through its alias
await user.files.read("dining"); // { path: "knowledge/preferences/", facts: ["Loves pasta."], markdown, ... }
await user.history.log(); // [{ id, actor: "decision", message: "stated a food preference", ... }]
```

### Give it to your agent

At the start of a turn, assemble the context packet and mount the read-only tools:

```ts
import { generateText, stepCountIs, type LanguageModel } from "ai";

declare const model: LanguageModel; // any AI SDK model

const packet = await user.context.assemble({ sessionId: "chat-42" });

const { text } = await generateText({
  model,
  system: `You are Ada's assistant. What you know about Ada:\n${JSON.stringify(packet)}`,
  prompt: "Order my usual for dinner.",
  tools: user.tools(), // list, read, grep, log, show, diff, todo_list, todo_read, sessions
  stopWhen: stepCountIs(5),
});
```

The packet holds five blocks: identity, the one-pager, the todo index, the recap of this chat session, and the session id. Assembling it never calls a model. The conversation itself stays with your application.

## How memory is shaped

Each user has one tree. The ten durable sectors are fixed:

```
entities/people/        entities/orgs/
knowledge/facts/        knowledge/preferences/      knowledge/decisions/
comms/phone/
timeline/daily/         timeline/weekly/
workstreams/active/     workstreams/completed/
sessions/               chat recaps: searchable, but flagged reliable: false
```

A file is an id, aliases, facts, and links to other files, and it renders as markdown:

```markdown
---
id: dining
type: preference
aliases: [pasta, takeout, dinner]
---
- Loves pasta.
- Related: [[maya]]
```

Aliases are what keyword search matches, so `takeout` finds `dining` even though the word is not in a fact. A link must point at a file that exists, or the commit is refused.

## Writing memory

All writes go through four calls. Your application decides when to make them.

| Call | What it writes | Model |
| --- | --- | --- |
| `decisions.decide` + `decisions.apply` | One commit that stores or corrects a file, or nothing for `drop` and `defer` | Depends on the plugin |
| `dream({ mode })` | One commit per consolidation operation | Language model |
| `sessions.compact` | The chat's recap under `sessions/`. Never a commit, never a durable file | Language model, for `compact` |
| `profile.refresh` | The one-pager cache (life, autonomy, voice) | Language model |

### Deciding what to keep

`screen` is a free first pass: no model, no query. It turns away messages with nothing to remember ("ok thanks!", "haha", "bye") so they never cost a model call:

```ts
const text = "ok thanks!";
if (user.decisions.screen(text).keep) {
  const ticket = await user.decisions.decide({ source: "turn", text });
}
```

`decide` asks a plugin for a ticket and never writes. `apply` validates the ticket and commits it, or refuses with a typed error. Three plugins ship:

```ts
import { llmDecisionPlugin, systemOneDecisionPlugin } from "memory-minus-one";

// 1. Rules, no model: formulaDecisionPlugin([...]) as in the quick start.

// 2. Any AI SDK language model writes the ticket.
const viaLlm = await user.decisions.decide(
  { source: "turn", text: "My sister Priya lives in Berlin" },
  { plugin: llmDecisionPlugin(), model },
);

// 3. laya, a 421M-parameter decision model, routes the statement on a local Ollama server.
//    ollama pull laya:421m-typed-decisions-mlx-fp16
const viaLaya = await user.decisions.decide(
  { source: "turn", text: "My sister Priya lives in Berlin" },
  { plugin: systemOneDecisionPlugin() },
);
```

laya answers two choice questions, what to do and where to file it. It needs no prompt and runs locally. It defers when it is not confident. On 36 labelled statements it picks the right sector 30 times.

Pass a `sessionId` to `decide` and the chat's recap goes to the plugin as context it should not trust. `apply` refuses any ticket aimed at `sessions/`, so a chat summary can never become a durable fact by accident.

### Dreaming

A dream consolidates the tree when you call it:

```ts
const { committed, rejected } = await user.dream({ mode: "standard", model });
```

| Mode | Reads | May |
| --- | --- | --- |
| `light` | Files changed since the last dream | `move` a fact between files, `rewrite` a file (shorten, redact a one-time secret) |
| `standard` | The whole tree | the same, and rewrites may also generalize an example into a trait or correct a wrong claim |
| `deep` | The whole tree | the above, plus `drop` a finished file and `rollup` dailies into a weekly file |

Every operation is its own commit, so `show` on the parent still has the old wording. If the model returns anything outside the operation schema, the dream is refused and nothing is written.

## Reading memory

### Search

| Function | Needs | Matches |
| --- | --- | --- |
| `search.lexical(query)` | Nothing | Exact id, then exact alias, then sector name, then every word in the facts |
| `search.embedding(query)` | An embedding model | Cosine similarity over one vector per file |
| `search.combined(query, { weights })` | An embedding model | `weights.lexical * lexical + weights.embedding * embedding` |

Every hit carries `section`, `kind`, and `reliable`. A recap from `sessions/` never outranks a durable file at the same tier. Vectors are computed on the first search after a file changes and cached per revision. A commit never waits on an embedding provider. Without an embedding model, `embedding` and `combined` throw `embedding_required` instead of quietly falling back to keywords.

### History

```ts
const [latest] = await user.history.log();
if (latest) {
  await user.history.diff(latest.id); // before and after for each file the commit touched
  if (latest.parentId) await user.history.show(latest.parentId, "dining"); // the file as it was
}
```

### Profile, todos, sessions

```ts
await user.profile.setIdentity({ name: "Ada", timezone: "Europe/Lisbon", email: null });
await user.profile.refresh({ model }); // regenerates the one-pager from the files
await user.todos.add({ title: "Book the dentist", owner: "user", body: "Any weekday morning." });
await user.sessions.compact({ sessionId: "chat-42", messages: [{ id: "m1", role: "user", content: "pasta tonight" }], model });
```

### Past chats: the gist or the whole thing

`compact` keeps the recap and the messages it was handed. Messages are merged by id, so compacting the same chat again does not repeat them. The agent's `sessions` tool lists past chats by date, reads a chat's recap, or pages through its full messages when the gist is not enough:

```ts
await user.sessions.list(); // [{ sessionId, openedAt, writtenAt, anchors }], newest first
await user.sessions.read("chat-42"); // the gist: anchors, open loops, identifiers, completed
await user.sessions.transcript("chat-42", { offset: 0, limit: 50 }); // the whole chat, a page at a time
```

Transcripts are read only when asked for. Search, listing, and the context packet never load them.

## Errors

Failures are `MemoryError`s with a typed `code`, so callers branch on the code, not the message:

```ts
import { MemoryError } from "memory-minus-one";

try {
  await user.decisions.apply(ticket);
} catch (error) {
  if (error instanceof MemoryError && error.code === "file_exists") {
    // store refuses to overwrite; send a correct ticket that names the file instead
  }
}
```

Codes include `unknown_user`, `unknown_file`, `file_exists`, `broken_link`, `invalid_ticket`, `invalid_dream`, `model_required`, and `embedding_required`. The full list is `memoryCodes`.

## Database

| Table | Holds |
| --- | --- |
| `mmo_user` | Identity |
| `mmo_commit` | One row per commit: parent, actor, message, time |
| `mmo_file_revision` | Every version of every file. Insert-only |
| `mmo_head` | The current revision of each file |
| `mmo_session_recap` | Chat recaps |
| `mmo_todo` | Todos |
| `mmo_profile` | The one-pager cache |
| `mmo_embedding` | One cached vector per file and model |
| `mmo_decision` | Every applied ticket, for audit |

`memory.users.delete(id)` erases everything a user owns, including history and transcripts, in one transaction, so a request to forget a person is one call.

`inspectMemoryTables(db)` reports missing tables and indexes and writes nothing. `ensureMemoryTables(db)` creates what is missing and is safe to run on every boot. Both work in the connection's current schema.

## Development

```bash
pnpm install
pnpm test           # the suite on in-process Postgres (PGlite)
pnpm typecheck      # src, test, and bench
pnpm test:laya      # live tests against laya on a local Ollama server; skips if it is not there
pnpm bench          # retrieval benchmark (needs Ollama)
pnpm bench:locomo   # LoCoMo retrieval benchmark (needs Ollama)
```

Set `TEST_DATABASE_URL` to run the suite against a real Postgres. A free temporary one is a single command away with `npx create-db`. CI runs the typecheck, the build, and the suite on PGlite and on Postgres 17 for every pull request.

## Learn more

| Doc | What it covers |
| --- | --- |
| [docs/project.md](../docs/project.md) | The map of the systems. Each has its own file under [docs/systems](../docs/systems) |
| [docs/systems/turn.md](../docs/systems/turn.md) | Who calls what during a conversation, and who is allowed to write |
| [docs/systems/instinct.md](../docs/systems/instinct.md) | The memory design this follows, and what we chose not to copy |
| [docs/rules.md](../docs/rules.md) | How the code is written |
| [docs/plan.md](../docs/plan.md) | The public API and the order it was built in |

## License

[PolyForm Shield 1.0.0](../LICENSE). You may use Memory Minus One for any purpose, including in commercial products and in production, and you may change it and ship it inside your own software. You may not use it to provide a product that competes with it: reselling it, or offering it or a fork of it as a memory library or memory service. For other terms, open an issue.

Version 0.1.0 was published under the MIT License, and that release stays MIT.
