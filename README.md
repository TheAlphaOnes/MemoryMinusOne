# Memory Minus One

A memory layer for an AI agent. You install one package, pass the Drizzle database you already have, and pass an [AI SDK](https://ai-sdk.dev) model when you want the library to read or write with a model. Memory for each user is a tree of files in your database. The library keeps its own history of that tree. It does not shell out to git, and it does not bring its own database.

The shape of the files follows a public reconstruction of how Instinct stores memory: sectors, aliases, links between records, a one-pager, a session recap, and keyword search. The images that reconstruction is based on are in `.context/instinct-memory-system/`. What we kept, and what we refused, is written down in [docs/systems/instinct.md](docs/systems/instinct.md). [docs/project.md](docs/project.md) is the map of the systems.

This package does not run a dream, compact a chat, or file a memory on its own. Your application calls those when it wants them.

The library is implemented and not published. The build order it followed is [docs/plan.md](docs/plan.md).

| Command | What it does |
| --- | --- |
| `pnpm test` | The suite on in-process Postgres (PGlite). Set `TEST_DATABASE_URL` to run it against a real server. |
| `pnpm typecheck` | Typechecks `src`, `test`, and `bench`. |
| `pnpm test:laya` | Live tests of the laya decision model on a local Ollama server. Skips if the server or model is missing. |
| `pnpm bench`, `pnpm bench:locomo` | Retrieval benchmarks. They need Ollama. |

CI runs the typecheck, the build, and the suite on PGlite and on Postgres for every pull request.

```ts
import { createMemory, ensureMemoryTables } from "memory-minus-one";

await ensureMemoryTables(db);
const memory = createMemory({ db, models: { language, embedding } });
const user = await memory.for(userId);
```

`db` is a Drizzle Postgres database. `language` and `embedding` are AI SDK models, and both are optional until a call needs them.

## What you will pass in

- A Drizzle instance pointed at your database. Our tables are prefixed `mmo_` and are created through `ensureMemoryTables`. That function does not touch your other tables.
- An AI SDK language model, on the calls that need one: deciding whether something is worth keeping, compacting a session, refreshing the one-pager, dreaming.
- An AI SDK embedding model, only if you want the second search channel.
- A decision plugin for `decide`: a formula with no model, the LLM plugin, or `systemOneDecisionPlugin()`, which routes with the laya decision model on a local Ollama server.

Lexical search does not need a model. It also does not need a vector index. Embeddings are optional and can be queried on their own or merged with the lexical score.

## What the agent is given

At the start of a turn the library can assemble five blocks: a small identity profile, a memory one-pager, a todo index, a compaction recap for that session, and the session id. The current conversation stays with your application.

The tools mounted by default can list, read, and search files, and can look at history. They cannot write memory. Writes go through a decision ticket, a dream, or a direct call from your application.

## Docs

| Doc | What it is |
| --- | --- |
| [docs/project.md](docs/project.md) | Map of the library. Each system has its own file under [docs/systems](docs/systems). |
| [docs/plan.md](docs/plan.md) | The module map, the public API, and the order we will build it in. |
| [docs/rules.md](docs/rules.md) | How the code is written: module boundaries, the `mmo_` prefix, models, tests. |

## License

[MIT](LICENSE)
