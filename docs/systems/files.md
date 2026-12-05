# Virtual files

The virtual file system is the current memory tree of one user. It is not a directory on disk. It is the set of file revisions that `mmo_head` points at. Reading is this module. Writing is not. A write is a commit. See [versioning](versioning.md).

It is separate so that search, tools, and dreaming all read one definition of a file, and so that "the current tree" cannot drift from "the latest commit".

## A file

| Field | Meaning |
| --- | --- |
| `id` | Stable name inside the user's tree. `dining`, not a path. Chosen by the ticket that created it. Unique per user. Does not change when the file moves sector. |
| `path` | Directory it is filed under, from the sector list. The full location is `path` + `id`. |
| `kind` | What the record is. Not the same field as the path. |
| `aliases` | Other strings that should hit this file in lexical search. Stored as given. Matched case-insensitively. |
| `facts` | The body. An ordered list of statements, not a free essay. |
| `links` | Other file ids in the same user's tree, written `[[id]]` in the markdown view. |

A fact is one sentence or one bullet the model can maintain. It can carry a date in the text ("stated on 2026-09-15"). We do not parse that date into its own column in the first version. The date in the prose is what Instinct stored, and it is what a later dream reads.

### Kind and path

The kinds on Instinct's records were `preference`, `person`, `organization`, and `conversation`. The tree image has more sectors than those four names. Kind and path stay different fields so a conversation digest can live under `comms/phone/` without overloading `kind`.

| Path | Kind filed here |
| --- | --- |
| `entities/people/` | `person` |
| `entities/orgs/` | `organization` |
| `knowledge/facts/` | `fact` |
| `knowledge/preferences/` | `preference` |
| `knowledge/decisions/` | `decision` |
| `comms/phone/` | `conversation` |
| `timeline/daily/` | `timeline` |
| `timeline/weekly/` | `timeline` |
| `workstreams/active/` | `workstream` |
| `workstreams/completed/` | `workstream` |
| `sessions/` | `session` |

`session` is the unreliable kind. A session file is a compacted conversation, not a fact. It is visible in this filesystem so search and `list` can see which section it is in. It is not in `mmo_head` and it has no commit history. [sessions](sessions.md) is the only writer. A decision ticket that names `sessions/` or `session` is rejected.

A ticket whose kind does not match the path is invalid. A person is not filed under `knowledge/preferences/`. Moving a fact between files can change which file holds it without changing this table. Moving a whole file between `workstreams/active/` and `workstreams/completed/` keeps kind `workstream` and changes the path. That move is a commit.

`timeline/raw`, `timeline/hourly`, and `timeline/monthly` are not sectors. See [instinct](instinct.md).

## The markdown view

Storage is columns. The view returned by `files.read` and by the `read` tool is markdown, because that is what the reconstruction showed the agent reading.

```markdown
---
id: dining
type: preference
aliases: [food, lunch, restaurants, takeout, delivery, dining]
---
- **Pasta:** Loves pasta; stated on 2026-09-15.
- Related: [[maya]]
```

`type` in the header is the kind. The path is not repeated inside the file. The tool result includes the path beside the markdown, so the model can see the sector without parsing a header we might forget to update.

Rendering is a pure function of the revision. Parsing that markdown back into a revision is also a pure function, used in tests. The model is not given a way to save a hand-edited markdown string. Writes go through tickets. See [decision](decision.md).

## Links

A link is a file id, not a path. Paths change when a workstream completes. Ids do not.

`[[maya]]` is valid only if user has a file with id `maya` at the time of the commit. A broken link fails the commit with `broken_link`. We do not keep dangling links and hope a later dream repairs them.

Links are one direction. If dining links to maya, maya does not automatically link back. A dream may add the reverse link as its own edit. The graph is whatever the commits stored.

## What is not a reliable file

A session summary is a file, under `sessions/`, and it is the one kind with `reliable: false`. It is listed and readable here. It is not versioned, and dreaming does not treat it as a fact. See [sessions](sessions.md).

These are easy to put in the tree and wrong to put there.

| Thing | Where it actually lives | Why |
| --- | --- | --- |
| One-pager | [profile](profile.md) | It is a cache derived from the reliable files. Putting it in the tree would let a dream edit the summary of the dream. |
| Identity | [users](users.md) | The application sets it. It is not a memory. |
| Todo | [todos](todos.md) | The context image treats the list as its own block, with bodies loaded separately. |
| An old revision | [versioning](versioning.md) | `files.read` is `HEAD` only. The old text is `history.show`. |

A dream that wants a durable fact out of a session file does not take it. The application sends that text through a decision ticket. The session file stays unreliable.

## Public operations

```ts
await user.files.list(path?)
await user.files.read(id)
```

`list` with no path returns the sector directories and the files at the top of each. `list("knowledge/preferences")` returns the files in that sector. `list` does not recurse through history.

`read` returns markdown, plus path, kind, aliases, and `reliable`. For a durable file, `reliable` is true and the body is the current revision. It fails with `unknown_file` when the id is not in this user's `HEAD` and is not a session file. An id that exists only in an old commit is not readable here. That read is `history.show`.

`read` of a session id returns the recap with `reliable: false`. That read does not consult `HEAD`.

There is no `files.write`. Creating and replacing a durable file goes through `decisions.apply` or a dream, both of which call versioning. A session file is created by its first `sessions.compact`.

## How it connects

- [versioning](versioning.md) owns the rows. This module is the read of `HEAD`.
- [search](search.md) ranks id, path, aliases, and fact text from that `HEAD`.
- [tools](tools.md) `list` and `read` call this module.
- [dreaming](dreaming.md) reads this tree, then submits commits. It does not update `mmo_head` itself.
- [profile](profile.md) reads this tree when refreshing the one-pager.

## Invariants

- For a reliable file, `files.read` and `history.show` of the latest commit return the same facts.
- A session file never appears in `history.show`. `reliable` on it is false.
- A file id in `HEAD` has exactly one current revision.
- Aliases are not unique. Two files may both alias `food`. Ranking then decides. See [search](search.md).
- Facts are ordered. Reordering is a new revision, not an invisible update.
