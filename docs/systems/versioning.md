# Versioning

Versioning is our history of one user's tree. The words are git's: commit, parent, log, show, diff. The program is not git. We do not shell out to `git`, we do not write a `.git` directory, and we do not read one.

It is separate so that every mutation has one implementation. Decision, dreaming, and a direct developer apply all call the same `commit`. None of them updates `mmo_file_revision` on its own.

## What a commit is

One saved change to a user's tree.

| Field | Meaning |
| --- | --- |
| `id` | The revision id we generate. Short enough to show the model. Unique per user. |
| `parent` | The previous commit for this user, or empty for the first. |
| `actor` | Who asked for it. One of `decision`, `dream`, `developer`. |
| `message` | One line a later `log` can show. For a dream, this is the kind of line in the revision image: "Moved a pending transfer detail from a person record to a workstream." |
| `time` | When we wrote it. |
| `files` | The file revisions this commit replaced or added. One commit may touch more than one file. A move does. |

`actor` is not `correction`. A correction is a commit whose message says it corrected something. The actor is whoever ran it, usually `dream` or `decision`. Adding `correction` as an actor would split one event across two concepts.

History is one line per user. The parent pointer is that line. The latest commit is kept on the user row as `head_commit_id`, which every commit already locks, so a write finds its parent in one row read instead of scanning the user's history. A database written before that column existed gets it added by `ensureMemoryTables`, and the next commit backfills it. We do not implement branches, remotes, merge, rebase, or tags. There is nothing to merge, because writers are serialized through this module.

## What is stored, what moves

`mmo_file_revision` is insert-only. A commit adds a row for each file it changed. The row holds the whole file after the change: id, path, kind, aliases, facts, links. We store the whole file, not a line diff. Diff is computed when someone calls `diff`. Whole files keep `show` a single read.

`mmo_commit` is insert-only.

`mmo_head` moves. It maps `(user, file id)` to the revision row that is current. A commit that removes a file from the tree deletes the head pointer and leaves the revision row. `files.read` misses it. `history.show` of the parent still returns it.

Nothing in history is updated to hide a mistake. Hiding is a new commit.

## The four operations history has to be able to record

From the Instinct revision image. Versioning does not know these names. Dreaming does, and it expresses each as one commit. See [dreaming](dreaming.md).

| Operation | What the commit contains |
| --- | --- |
| Move a fact from a person file to a workstream file | Two file revisions in one commit. The person file no longer has the fact. The workstream file does. |
| Shorten a narrative and generalize an example | One file revision. The new facts are shorter. The parent revision still has the narrative. |
| Replace a one-time code with generic wording | One file revision. The code is absent from the new facts and present in the parent. |
| Replace a wrong claim with a dated correction | One file revision. The new fact is the correction. The parent still has the wrong claim. |

A normal decision `store` is a commit with one new file, or one replaced file if the id already exists. A decision `correct` is a commit with one replaced file, and the ticket's `supersedes` id is that file. `drop` and `defer` do not commit. See [decision](decision.md).

## Public operations

```ts
await user.history.log()
await user.history.show(commit)
await user.history.diff(commit)
```

`log` returns this user's commits, newest first: id, parent, actor, message, time, and the file ids touched. It does not return file bodies. Bodies are `show`.

`show(commit)` returns every file revision in that commit. `show(commit, fileId)` returns one file as of that commit, walking parents until the file appears. It fails with `unknown_commit` or `unknown_file`. Showing a file that was created after that commit fails with `unknown_file`. It does not return the modern file under an old label.

`diff(commit)` returns, for each touched file, the facts and path before and after. "Before" is the parent revision of that file, or empty if the commit created it. The result is structured, not a unified text diff. Tools may render it as text. See [tools](tools.md).

There is no `history.revert` in the first version. Reverting is a new commit that writes the old facts back, and the caller can do that with a ticket. A dedicated revert hides that it is an ordinary commit.

## What it refuses

- A commit with no user.
- A file with an empty id, or with aliases, facts, or links that are not lists of strings. That is `invalid_file`. Every write path reaches the tree through `commit`, so this is the one place a malformed row is stopped before it can make the user's tree unreadable.
- A commit that links to a file id the user does not have, unless this same commit creates that id.
- A commit with a stale parent. There is no such case to refuse: the caller does not supply a parent. The adapter reads it inside the transaction, under a row lock on the user, so writers are serialized and the parent is always current.
- A branch name, a tag, or a remote.
- Deleting a revision row.

## How it connects

- [files](files.md) is the read model of `mmo_head`.
- [decision](decision.md) `apply` calls `commit` for `store` and `correct`.
- [dreaming](dreaming.md) calls `commit` once per operation.
- [tools](tools.md) `log`, `show`, and `diff` call this module and cannot call `commit`.
- [search](search.md) reads `HEAD` only. Older revisions are not in the search index. The model reaches them with `show`.

## Invariants

- For every head pointer, the revision row exists and belongs to the same user.
- Walking `parent` from the latest commit reaches the first commit and does not cycle.
- After a commit, `files.read(id)` equals the revision that commit wrote for that id.
- After a commit, `history.show(parent, id)` still returns the previous facts when the file existed before.
