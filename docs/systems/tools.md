# Tools

Tools are the AI SDK objects the answering agent uses to look at one user's memory. They are read-only. The agent is not the writer. Decision, dreaming, compaction, and the application's own calls are the writers. See [instinct](instinct.md).

They are separate so the model boundary stays a thin list of functions over the other systems, and so a write cannot arrive disguised as a tool.

## The set `user.tools()` returns

Closed over the user id from `memory.for`. None of them takes a user id argument. A model that tries to pass one is ignored. There is no tool that accepts a different user.

| Tool | Calls | Input | Returns |
| --- | --- | --- | --- |
| `list` | [files](files.md) `list` | Optional path | Names and ids under that path |
| `read` | [files](files.md) `read` | File id | Path, kind, aliases, `reliable`, markdown |
| `grep` | [search](search.md) `lexical` | Query, optional limit | Hits with file id, section, kind, `reliable`, score, and the first 400 characters of the file's text. Not embeddings. |
| `search` | [search](search.md) `combined` | Query, optional limit | The same hits, ranked by keywords and meaning together. Only present when `createMemory` was given an embedding model. |
| `log` | [versioning](versioning.md) `log` | Optional limit | Commit id, actor, message, time, file ids. Not bodies. |
| `show` | [versioning](versioning.md) `show` | Commit id, optional file id | The file or the commit's files, as markdown |
| `diff` | [versioning](versioning.md) `diff` | Commit id | Before and after for each touched file |
| `todo_list` | [todos](todos.md) `list` | None | Id, owner, title, status. No bodies. |
| `todo_read` | [todos](todos.md) `read` | Todo id | Body and timestamps |
| `sessions` | [sessions](sessions.md) `list`, `read`, `transcript` | Optional id, optional `detail` (`gist` or `full`), optional `offset` and `limit` | No id: past chats, newest first, with start time and anchors. An id: the recap (`gist`, the default) or the messages a page at a time (`full`, 50 by default, at most 200) |

`sessions` lets the agent answer from the gist and go to the full chat only when the gist lacks the detail, such as exact wording or what was said on one day.

`grep` is lexical on purpose. The probe image is a keyword search. When the memory has an embedding model, `user.tools()` also returns `search`, over combined search; without one it does not, so the tool list never offers a tool that cannot run.

Both return each hit's text, cut to 400 characters. The first version returned ids only, and an agent had to `read` each hit to know what it said. In the Eve benchmark (sarvam-105b, 300 LoCoMo questions) an agent with those tools read one to three of twenty hits and answered "I do not know" when the answer was in a hit it never opened. It scored 38.3% on those 300 questions. With text on every hit and the `search` tool, the same agent scored 62.0% with half the tool calls (1.9 a question against 3.6). See docs/research on the benchmark branch.

## What is not in the set

| Not included | Why |
| --- | --- |
| A write, an apply, or a commit | The agent does not edit memory. |
| `decide` | Judgment is not a tool the answering model runs on itself in the default harness. The application calls it. |
| `dream` | A dream is expensive and the application chooses the mode. |
| `sessions.compact` | Compaction is an application call. See [sessions](sessions.md). |
| `profile.refresh` or `setIdentity` | Identity is the application's. The one-pager is a cache the application refreshes. |
| `todos.add`, `todos.complete` | Default tools do not write the list. The application mounts writers if it wants them. |
| A shell | There is no disk tree and no git binary. `log`, `show`, and `diff` are the git-shaped tools. |
| `search.embedding` alone | Combined search covers it, and `search` is only mounted when there is a model to run it. |

A test that takes `user.tools()`, inspects each tool's execute, and finds a call that changes `mmo_head`, `mmo_todo`, `mmo_profile`, or `mmo_session_recap` is a failed test.

## Shape

Each tool is built with the AI SDK `tool` helper: a description, a Zod input schema, and `execute`. Descriptions say what the tool reads and name the sector paths, so the model can `list` without a separate manual. Descriptions do not say the tool can fix or store memory.

`execute` returns JSON-serializable data. It does not return a class instance. Errors from the underlying module are caught and returned as `{ error: code }` rather than thrown, so a missing file is a tool result the model can read. The codes are the same codes the modules throw: `unknown_file`, `unknown_commit`, `unknown_todo`, `invalid_query`.

`grep` with an empty query returns `invalid_query`. It does not list the whole tree. `list` is how the model lists.

## How the application mounts them

```ts
const tools = user.tools()

await streamText({
  model,          // the application's answering model, not ours
  tools,
  messages,
})
```

The library does not call `streamText` or `generateText`. It does not see the conversation. Mounting the tools is the application's harness. The context packet is mounted separately, as system text the application assembles. See [context](context.md). Tools do not inject the packet, and the packet does not call tools.

## How it connects

Tools call [files](files.md), [search](search.md) lexical, [versioning](versioning.md) reads, and [todos](todos.md) reads. They do not call [decision](decision.md), [dreaming](dreaming.md), [sessions](sessions.md), or [profile](profile.md).

The model reaches an old fact with `log` and then `show`. That is the "only if it looks" path from the Instinct notes. We do not put old revisions into `grep`.

## Invariants

- `user.tools()` returns the same names every time: nine, plus `search` when the memory has an embedding model.
- Every execute uses the user id the handle was built with.
- No execute takes a model argument.
- No execute writes.
