# Rules

How code in this repository is written. The modules and the build order are in [plan.md](plan.md). If a rule and a shortcut disagree, the rule wins.

## Modules

One module does one job. The jobs are listed in [plan.md](plan.md) and are not merged because two of them happen to be called from the same place.

A module exports from its `index.ts` only. Other modules import that file, not a file inside the module. If a function is not in `index.ts`, it is private.

Imports point at the database port, versioning, and the virtual-file types. They do not point at another module's queries. `dream` does not update a file row. It returns operations and `apply` commits them. `context` does not search. `search` does not write. `decide` does not write.

The Drizzle adapter is the only place that imports `drizzle-orm` or a Drizzle driver. Passing "the Drizzle instance" stops at the adapter. Everything past it sees the port.

No file in this package imports Next.js, Nuxt, React, Hono, or another application framework.

## The database

Every table, index, and enum name starts with `mmo_`.

`ensureMemoryTables` creates a missing table of ours. It does not drop, rename, or alter a table whose name does not start with `mmo_`. There is no code path that generates a migration for the caller's whole database.

Every query that reads or writes memory includes the user id. A function that can return a row without a user id is a bug. A query that joins two users' rows is a bug.

History rows are inserted. They are not updated to hide a mistake. The one removal is `users.delete`, which erases everything a user owns on request. It is erasure, not a correction. A correction is a new revision. A cache that is allowed to be replaced in place is named as a cache, and today that is only `mmo_profile` and `mmo_head`.

## Models

A model call uses the AI SDK model object the caller passed on that call, or the default they passed to `createMemory`. There is no key, no base URL, and no provider package in this repository. One exception: `systemOneDecisionPlugin` calls a decision model (laya, by default) on a local Ollama server over its `/v1/systemone` endpoint, with a default base URL the caller can override. A decision model has no decoder, so the AI SDK cannot call it.

A function that does not need a model does not take one. `files.read`, `history.log`, `search.lexical`, `context.assemble`, and `todos.list` do not accept a model argument.

If an embedding model is required and none was passed, the function throws a typed error. It does not fall back to lexical search.

## Public functions

A public function does the one thing its name says.

- `decide` returns a ticket.
- `apply` commits a ticket or refuses it.
- `compact` writes the unreliable session file and does not write a reliable memory file.
- `dream` runs only when called, and only at the mode that was asked for.
- `search.lexical`, `search.embedding`, and `search.combined` stay three functions.

A convenience that hides one of those steps is not added. The caller can sequence two calls.

Input and output types live next to the function. Tickets, modes, sectors, and actors are unions, not unchecked strings, at the boundary. Inside a plugin the model output is parsed into that union or rejected. A plugin cannot return a sector the core does not know.

Errors are typed values with a `code`. Callers should not have to read `message` to know what happened. Codes we already know we need: `unknown_user`, `user_exists`, `unknown_file`, `unknown_commit`, `unknown_todo`, `unknown_sector`, `unsupported_dialect`, `file_exists`, `invalid_file`, `broken_link`, `model_required`, `embedding_required`, `plugin_required`, `invalid_ticket`, `invalid_dream`, `invalid_recap`, `invalid_profile`, `invalid_todo`, `invalid_query`, `invalid_weights`.

Pure helpers live in `utilities`. That module does not import the database port and does not take a model. Markdown rendering, id slugs, score math, and ticket parsing go there so the systems stay free to call them without owning a second copy. See [systems/utilities.md](systems/utilities.md).

The default tools cannot write. A test that mounts the default tool set and finds a write is a failed test.

## Tests

Pure rules are tested without a database and without a network call: ticket validation, lexical ranking, score merging, markdown rendering, path checks.

Database behavior is tested against Postgres, with `ensureMemoryTables`, and with at least one table that is not ours present in the database under test.

Model behavior is tested with a fake AI SDK model that returns a prepared result. Tests do not call a live provider.

The Instinct images are fixtures, not folklore. In particular:

- lexical tests assert the hits and the misses in the query image
- dream tests assert the four revisions in the revision image
- context tests assert the five blocks in the context image, including `generatedAt` on the one-pager

A test that only checks a function returns something is not a test of that behavior.

## Style

TypeScript, `strict`. No `any` at a module boundary. No non-null assertion to silence a case the types could express.

Comments are for an invariant the code cannot say by itself, such as why `mmo_file_revision` is insert-only. They are not a narration of the next line.

Do not add a dependency for a job the standard library or the AI SDK already does. Do not add a dependency "for later".

Do not copy a chunk of Instinct's reported prompt, Supermemory's client, or any other product's source into this repo. We may copy the structure of a memory file, because that structure is the design. We do not copy their code.

## Changes

A change belongs to one phase in [plan.md](plan.md), or it is a fix to one that has landed. It does not reach into the next phase because the file was already open.

When the change is finished, commit it. The commit rule is in [AGENTS.md](../AGENTS.md).
