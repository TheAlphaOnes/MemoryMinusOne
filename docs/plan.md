# Plan

Build order for Memory Minus One. The behavior each phase is aiming at is described in the system files linked from [project.md](project.md). The way the code is written is [rules.md](rules.md).

The phases below are implemented in `src/`. `0.0.0` is not published.

## Decisions that stay fixed

- One package, no framework code in it. Next.js and Nuxt adapters are out of this plan.
- The caller passes a Drizzle instance for the database they already use. Modules depend on a database port. Only the Drizzle adapter imports Drizzle. Postgres is the first adapter. Another dialect is another adapter. An unsupported dialect fails with `unsupported_dialect` and writes nothing.
- Every table, index, and enum starts with `mmo_`. `inspectMemoryTables` reports what is missing and writes nothing. `ensureMemoryTables` creates missing `mmo_` tables and never touches anything else.
- Models and embeddings enter only as AI SDK models the caller passes. No provider SDK in this repo.
- Every stored operation takes a user id. No default user. No cross-user query.
- The answering agent gets read tools only. Writes happen in `decide` + `apply`, in `dream`, in `sessions.compact`, or in a direct developer call. `compact` writes only the unreliable `sessions/` file.
- Dreaming, compaction, and decision do not run on a timer inside the library.
- Lexical search ships first and stays useful with no embedding model. Embeddings are a second channel. Combined search is a third function. No vector index in the first version.
- History uses git's words. It does not use git. No branches, remotes, merge, rebase, or tags.
- The durable sectors are the ten paths in the Instinct tree image. `sessions/` is an eleventh, unreliable, and it is ours. See [systems/files.md](systems/files.md). We do not add `timeline/raw`, `timeline/hourly`, or `timeline/monthly` just because a README we could not see mentioned them.

## Modules

Dependency direction is downward. A module may import the public surface of a module above it in this list. It may not import the other way, and it may not import past an `index.ts`.

```
utilities                   pure helpers: markdown, ids, scores, ticket parsing. No database. No model.
schema definitions          drizzle tables, prefix mmo_
database port               the queries the modules are allowed to run
users                       identity fields, user row
versioning                  commits, log, show, diff
virtual files               HEAD of the tree, links, aliases, markdown view
search / lexical            id, path, alias, body
search / embedding          optional, AI SDK embedding model
search / combine            both scores, or a typed error
decision                    plugin contract, llm plugin, formula plugin, apply
sessions                    compaction recaps
todos                       index vs body
profile                     one-pager cache and refresh
dream                       light, standard, deep
tools                       AI SDK read tools
context                     the five-block packet
drizzle adapter             the only Drizzle import
package entry               createMemory and the public types
```

`dream` and `decision` both commit through `versioning`. Neither writes a file table directly.

## Public surface

Names here are the contract we are building toward. They can tighten during a phase. They do not grow extra responsibilities.

```ts
const memory = createMemory({
  db,                       // Drizzle instance. Required.
  decision,                 // DecisionPlugin. Optional.
})

await memory.users.create({ id, name, timezone, email })
await memory.users.get(id)

const user = memory.for(userId)

await user.files.list(path)
await user.files.read(id)

await user.history.log()
await user.history.show(commit)
await user.history.diff(commit)

await user.search.lexical(query)
await user.search.embedding(query, { model })   // model required if none was bound
await user.search.combined(query, { model, weights })

const ticket = await user.decisions.decide(input, { model })
await user.decisions.apply(ticket)

await user.dream({ mode: "light" | "standard" | "deep", model, refreshProfile })

await user.sessions.compact({ sessionId, messages, model })
await user.sessions.read(sessionId)

await user.profile.get()                        // identity + one-pager + generatedAt
await user.profile.refresh({ model })
await user.profile.setIdentity({ name, timezone, email })

await user.todos.list()
await user.todos.read(id)
await user.todos.add({ title, body, owner })
await user.todos.complete(id)

const packet = await user.context.assemble({ sessionId })
const tools = user.tools()                      // AI SDK tools, read-only
```

`decide` does not write. When it is given a session id, it attaches that session file as an untrusted directive. `apply` does not call a model, and it rejects a ticket aimed at `sessions/`. `compact` does not write a reliable file and does not write a commit. `dream` does not run unless called, and it does not read `sessions/`. `combined` does not silently degrade to lexical when no embedding model was given. Every search hit includes `section` and `reliable`.

A language model or an embedding model can be passed on the call. `createMemory` may also take defaults so the caller does not repeat them. A default never invents a provider.

## Tables

Owned by the schema module. Columns are settled in the phase that first needs the table, not before. The responsibilities are fixed now.

| Table | Holds |
| --- | --- |
| `mmo_user` | Id, name, timezone, email |
| `mmo_commit` | User, parent, actor, message, time |
| `mmo_file_revision` | The file as of one commit: id, path, kind, aliases, facts, links |
| `mmo_head` | User + file id → current revision |
| `mmo_session_recap` | The `sessions/` file: id, user, opened-at, range, the four recap parts, written-at. Not a revision. |
| `mmo_todo` | User, title, body, owner, status |
| `mmo_profile` | The one-pager sections and `generatedAt` |
| `mmo_embedding` | File id, model id, vector. Unused until the embedding phase. |
| `mmo_decision` | The ticket, stored so a write can be audited. Apply writes it. |

`mmo_file_revision` is append-only. `mmo_head` moves. That is the whole versioning model.

## Phases

Each phase ends with its own tests and its own commit. A later phase does not start by rewriting an earlier module's public functions.

### 1. Package skeleton

TypeScript, strict, a single entry point, the module folders above as empty public surfaces, and the database port as types. The Drizzle adapter is a stub that typechecks against the port. No behavior yet.

Done when a consumer can import `createMemory` and the project fails to build if a module imports Drizzle from anywhere but the adapter.

### 2. Users and tables

`mmo_user`, `inspectMemoryTables`, `ensureMemoryTables`, `users.create`, `users.get`, `for(userId)`. Calling `for` with an unknown user fails with a typed error. A test runs `inspect` and `ensure` against a database that already has an unrelated table and checks that the unrelated table is still there, untouched. `inspect` itself writes nothing.

### 3. Virtual files and history

Create, read, and list files. Every create is a commit. `log`, `show`, and `diff` work. A second write to the same file id does not destroy the first revision. Links are `[[id]]` and are rejected if the target id does not exist for that user. Aliases are stored as given.

The markdown view round-trips the header shape from the Instinct notes: `id`, `type`, `aliases`, then the fact list.

### 4. Lexical search

The query image is the test list.

- `pasta` and `takeout` both rank the dining preference first, with `takeout` hitting because it is an alias.
- A person's name, `my gf`, and `romantic partner` rank that person first when those strings are the aliases.
- `Italian noodles I enjoy` returns no lexical hit. The test asserts the absence.
- `pazta` returns no lexical hit. The test asserts the absence.

An extra character on a stored name is not given a special fuzzy mode in this phase. If it matches, it matches because a token still matched. We do not add edit-distance search to imitate one row of the image.

Every hit includes `section`, `kind`, and `reliable`. A `sessions/` hit is `reliable: false` and ranks below a reliable hit at the same tier.

### 5. Read tools

The eight tools in [systems/tools.md](systems/tools.md), built with the AI SDK `tool` helper, closed over one user id. A test calls each tool's `execute` without a model and checks it cannot write. `grep` calls lexical search. `log`, `show`, and `diff` call versioning.

### 6. Decision

The ticket type, validation, the formula plugin, and the LLM plugin. `apply` of `store` and `correct` makes one commit. `apply` of `drop` and `defer` makes none. A ticket whose sector is not a durable path fails validation, including `sessions/`. When `sessionId` is set, `decide` attaches that session file and does not copy it into the ticket. The LLM plugin test uses a fake model that returns a fixed ticket, so the test does not call a provider.

A formula plugin is enough to file "the user said they like pasta" into `knowledge/preferences` without a model. That has to work before the LLM plugin is trusted.

### 7. Sessions

`compact` and `read`. The first `compact` creates the `sessions/` file, and no commit. (An earlier `open` call was removed: it only stored an empty recap, which `read` already returns.) The stored recap has anchors, open loops, exact identifiers, and completed work, plus the session id and the time it was written. Compaction does not insert into `mmo_head`. `files.list("sessions")` shows the file. `history.show` does not. The test uses a fake model.

### 8. Profile, todos, context

Identity is writable and is not generated. `profile.refresh` writes the three sections and `generatedAt`, using a fake model in tests. Todos split index and body. `context.assemble` returns the five blocks and does not call a model. A missing recap is an empty recap, not an error. A missing one-pager is an empty one-pager with no `generatedAt`, not an invented paragraph.

### 9. Embeddings and combined search

Store a vector per file when the caller passes an embedding model. `search.embedding` ranks by similarity over that user's vectors. `search.combined` merges lexical and embedding scores with explicit weights. With no embedding model, `search.embedding` and `search.combined` throw a typed error.

The test that lexical search failed in phase 4 is the test this phase should pass: `Italian noodles I enjoy` ranks dining when the embedding model maps that phrase near the dining file. The fake embedding model in the test returns those vectors directly. No network.

### 10. Dreaming

`dream({ mode, model })` reads what the mode allows, asks the model for operations, and applies each one as a commit. It does not update `mmo_file_revision` except through `apply`.

The revision image is the test list, with a fake model that requests each operation:

| Mode under test | Operation | Assert |
| --- | --- | --- |
| `light` | Move a transfer detail from a person file to a workstream file | Person file no longer has it. Workstream file does. The old person revision is still in `show`. |
| `standard` | Shorten a narrative and replace an example with a trait | The current file is shorter. The old narrative is in history. |
| `light` | Replace a one-time code with generic wording | The code is absent from `HEAD` and still present in the parent revision. |
| `standard` | Replace a wrong claim with a correction | The current fact is the correction and names the date. The wrong claim remains in history. |

`deep` is the same apply path with a wider read. It is not a second implementation.

A dream that is not called does not run. There is no timer to test.

## Later, not in these phases

- Next.js or Nuxt helpers
- A vector index, only if a single user's file count outgrows a sequential similarity scan
- Edit-distance search
- Branches, merge, remotes
- `timeline/raw`, `timeline/hourly`, `timeline/monthly`
- Multimodal files
- A scheduled dream
- Procedural memory (skills, "how I like this done"). The Instinct reconstruction did not find any, and we are not adding a kind we have not designed.

## Worked example

The dining file, end to end, once the phases exist. This is the story the tests are telling. It is not a shortcut around them.

1. The application records a user and sets name, timezone, and email.
2. A turn contains "I love pasta, get me some tonight." The application calls `decide`. The ticket says `store`, sector `knowledge/preferences`, aliases including `pasta` and `takeout`.
3. `apply` writes commit one. `files.read` returns the markdown view.
4. Lexical search for `takeout` ranks that file. Lexical search for `Italian noodles` does not.
5. The chat ends. The application calls `sessions.compact`. The recap mentions dinner. The preference tree does not change.
6. The next turn calls `context.assemble` and gets identity, a one-pager if one has been refreshed, the todo index, that recap, and the session id. The model can `grep` for pasta.
7. Later the application calls `dream({ mode: "standard" })`. One commit generalizes "get me some tonight" into a stable preference and drops the one-off errand. `show` on the parent still has the original wording.
8. With an embedding model, `Italian noodles` ranks the dining file through `search.embedding` or `search.combined`, and still does not rank it through `search.lexical`.
