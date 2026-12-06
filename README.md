# memory-minus-one

Long-term memory for AI agents, stored in the Postgres you already run. Every change is a commit you can `log`, `show`, and `diff`.

[Website](https://mmo.taohq.org) · [Docs](https://mmo.taohq.org/docs) · [Benchmarks](https://mmo.taohq.org/benchmarks) · [GitHub](https://github.com/TheAlphaOnes/MemoryMinusOne)

- A markdown file tree per user (people, preferences, decisions, workstreams) in nine `mmo_` tables beside your own.
- Full version history: a correction is a new commit, with the reason attached.
- Keyword search with no model, optional embedding search, and a combined search that merges both.
- Any AI SDK model, or none. Nothing runs in the background.
- 70.4% on LoCoMo read by an open model, at a twentieth of the tokens of the full conversation.

## Install

```bash
pnpm add memory-minus-one drizzle-orm ai
```

`drizzle-orm` and `ai` are peer dependencies. Add a Postgres driver such as `postgres` or `pg`, or `@electric-sql/pglite` for tests. Node 20 or later.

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

## Agent skill

Teach your coding agent the library:

```bash
npx skills add TheAlphaOnes/MemoryMinusOne
```

The skill also ships in this package under `skills/memory-minus-one`.

## Learn more

- [Quickstart](https://mmo.taohq.org/docs/quickstart)
- [Concepts](https://mmo.taohq.org/docs/concepts/architecture)
- [API reference](https://mmo.taohq.org/docs/api/create-memory)

## License

[PolyForm Shield 1.0.0](https://polyformproject.org/licenses/shield/1.0.0): free to use in your products, including commercially, but not to build a competing product.
