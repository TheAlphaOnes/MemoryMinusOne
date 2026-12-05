# Schema

Schema is the set of tables we add to a database the application already has, and the port the rest of the library uses to touch them. It is separate so that no memory behavior imports Drizzle, and so that creating our tables cannot touch theirs.

The caller passes the Drizzle instance they already have. Any database Drizzle supports is the promise. Postgres is the first adapter we implement and test. A second dialect is a second adapter behind the same port, not a rewrite of the modules. An instance we do not have an adapter for yet fails with `unsupported_dialect` and creates nothing.

## The prefix

Every table, index, and enum starts with `mmo_`. The prefix is the whole isolation strategy. We do not use a separate database, a separate schema name, or a runtime check after the fact. If the name does not start with `mmo_`, it is not ours.

## What the application calls

Three exports, and nothing that runs on import.

- The table objects, so the application can read the exact shape.
- `inspectMemoryTables(db)`, which reports which `mmo_` tables are present, which are missing, and which `mmo_` indexes are missing (`missingIndexes`). It looks in `current_schema()`, the schema `ensure` creates them in. It writes nothing.
- `ensureMemoryTables(db)`, which creates any missing `mmo_` table and its `mmo_` indexes (`memoryIndexNames`), and then stops. Running it twice is safe.

`inspect` is how the application looks before it generates anything. `ensure` is the only writer. Neither one drops, renames, truncates, or alters a table whose name does not start with `mmo_`. Neither takes a Drizzle Kit config, and neither migrates the application's database. Constructing `createMemory` does not create tables. The application calls `inspect`, then `ensure`, when it is ready. That is the whole management surface, so generating our tables cannot sweep theirs.

A required test: run `ensureMemoryTables` on a database that already contains a table not named `mmo_*`, then read that table back. It is still there, with its rows.

The adapter is chosen from the Drizzle instance. Queries do not branch on dialect inside a memory module.

## The port

Modules do not import `drizzle-orm` or a driver. They call a port: insert this revision, move this head, read commits for this user, and so on. The Drizzle adapter is the only file that knows what a Drizzle instance is. `createMemory({ db })` hands the instance to the adapter and gives every other module the port.

The port's methods take a user id even when the caller is the scoped handle. The handle closing over the id is a convenience. The port still requires it, so a module cannot forget.

## Tables

Columns are settled in the phase that first writes the table. The responsibilities are fixed.

| Table | Holds | Who writes | Replace in place? |
| --- | --- | --- | --- |
| `mmo_user` | Id, name, timezone, email, and `head_commit_id`, the user's latest commit | [users](users.md) | Yes: identity fields, and the head pointer on each commit |
| `mmo_commit` | User, parent, actor, message, time | [versioning](versioning.md) | No |
| `mmo_file_revision` | File as of one commit: id, path, kind, aliases, facts, links | [versioning](versioning.md) | No |
| `mmo_head` | User + file id → current revision | [versioning](versioning.md) | Yes. This pointer is the current tree. |
| `mmo_session_recap` | Session, user, opened-at, message range, four recap parts, transcript, written-at. `ensureMemoryTables` adds the `transcript` column to a table created before it existed. This is the `sessions/` file. It is not a revision. | [sessions](sessions.md) | `open` inserts the empty row. A later compact replaces the recap fields. |
| `mmo_todo` | User, title, body, owner, status, times | [todos](todos.md) | Yes, status and body |
| `mmo_profile` | Three one-pager sections, `generatedAt` | [profile](profile.md) | Yes. It is a cache. |
| `mmo_embedding` | User, file id, model id, vector | [search](search.md) | Yes, when `HEAD` for that file changes |
| `mmo_decision` | The ticket and whether it was applied | [decision](decision.md) | No |

`mmo_file_revision` is insert-only. `mmo_head` is the only pointer that moves. That split is the versioning model. See [versioning](versioning.md).

`mmo_embedding` is created with the other tables so a later phase does not migrate a caller's database by surprise. It stays empty until an embedding model is used.

## What it refuses

- A query, from us, against a table that is not in the list above.
- A migration helper that diffs the whole database.
- A module importing Drizzle because the port was missing a method. The method is added to the port. The import is not added to the module.

## How it connects

Every system that stores a row uses the port. None of them names a SQL dialect. The public package entry is the only other file that sees the Drizzle instance, and it only passes it to the adapter.
