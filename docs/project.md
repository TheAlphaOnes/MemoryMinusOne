# Memory Minus One

One library. The application passes a Drizzle database and, when a call needs a model, an AI SDK model. Memory for one user is a tree of files in that database. The library keeps its own history of the tree and gives the agent read-only tools.

It is not Instinct and it is not Supermemory. Framework adapters are a later package. This one stays framework-free.

Each system below is one module. It does the job in its file and does not reach into another module's tables. How a turn uses them is [systems/turn.md](systems/turn.md). The order to build them is [plan.md](plan.md).

## Systems

| System | File | What it owns |
| --- | --- | --- |
| Instinct, as evidence | [systems/instinct.md](systems/instinct.md) | What the six images show, what we copy, and what we refuse. Not a runtime module. |
| Users | [systems/users.md](systems/users.md) | The user row and the rule that every operation names one user. |
| Schema | [systems/schema.md](systems/schema.md) | The `mmo_` tables, `ensureMemoryTables`, and the database port. |
| Virtual files | [systems/files.md](systems/files.md) | The current tree: id, path, kind, aliases, facts, links, markdown view. |
| Versioning | [systems/versioning.md](systems/versioning.md) | Commits, `log`, `show`, `diff`. Git's words, not git. |
| Decision | [systems/decision.md](systems/decision.md) | The plugin that returns a ticket, and `apply`, which is the only way new text becomes a commit. |
| Dreaming | [systems/dreaming.md](systems/dreaming.md) | The consolidation pass. Application-triggered. Modes `light`, `standard`, `deep`. |
| Sessions | [systems/sessions.md](systems/sessions.md) | The unreliable `sessions/` file. The developer opens a chat and, later, compacts it. |
| Profile | [systems/profile.md](systems/profile.md) | Identity, which the application sets, and the one-pager, which is a generated cache. |
| Todos | [systems/todos.md](systems/todos.md) | The task index. Bodies stay behind a read. Dreaming does not touch them. |
| Search | [systems/search.md](systems/search.md) | Lexical, embedding, and combined. Three functions. No vector index. |
| Tools | [systems/tools.md](systems/tools.md) | The eight read-only AI SDK tools. |
| Context | [systems/context.md](systems/context.md) | The five-block packet for the start of a turn. |
| A turn | [systems/turn.md](systems/turn.md) | Who calls what, and who is allowed to write. |
| Utilities | [systems/utilities.md](systems/utilities.md) | Shared pure helpers. No database and no model. Internal to the package. |

## The boundary

The answering agent receives the context packet and the read tools. It does not write files, todos, the one-pager, or recaps.

`decide`, `compact`, and `dream` run when the application calls them. The library does not start them because a message arrived.
