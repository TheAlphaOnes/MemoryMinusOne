# Context

Context assembles the packet the application puts in front of the model at the start of a turn. It reads three stores and returns one value. It does not search, it does not call a model, and it does not write.

It is separate so the five blocks from the Instinct image have one definition. Profile, todos, and sessions do not each know how to introduce themselves to a model.

## The call

```ts
const packet = await user.context.assemble({ sessionId })
```

`sessionId` is required. It is the fifth block, and it is how the recap is chosen. There is no "current session" inside the library.

The call does not take messages. The live conversation stays with the application. The post's diagram has the same split: conversation on one side, the memory packet on the other.

## The packet

```ts
type ContextPacket = {
  identity: { name: string | null; timezone: string | null; email: string | null }
  onePager: {
    life: string | null
    autonomy: string | null
    voice: string | null
    generatedAt: string | null
  }
  todos: Array<{ id: string; owner: string; title: string; status: "pending" | "done" }>
  recap: {
    anchors: string[]
    openLoops: string[]
    identifiers: string[]
    completed: string[]
    writtenAt: string | null
  }
  sessionId: string
}
```

| Block | Source | Empty when |
| --- | --- | --- |
| Identity | [users](users.md) via [profile](profile.md) `get` | The application has not set the fields. Nulls, not omitted keys. |
| One-pager | [profile](profile.md) | No `refresh` has succeeded. Sections null, `generatedAt` null. |
| Todos | [todos](todos.md) `list` | No todos. An empty array. Bodies are not included. |
| Recap | [sessions](sessions.md) `read` | This session has never been compacted. Empty arrays, `writtenAt` null. The block is the unreliable session file, consumed on this turn. |
| Session id | The argument | Never empty. The call requires it. |

Empty blocks are present. The application renders them or skips them. We do not drop a block because it is empty, and we do not fill it with a placeholder sentence. A placeholder would be a fact the model might repeat.

`generatedAt` is the addition the Instinct snapshot did not have. The application should show it next to the one-pager. A page with a null `generatedAt` has never been generated. A page with an old `generatedAt` is stale, and the model is allowed to distrust it. We do not refuse to return a stale page. Refresh is the application's call. See [profile](profile.md).

Todo bodies stay out. The model uses `todo_read` for one id. See [tools](tools.md).

## What assemble does not do

- Call a language model or an embedding model.
- Call `profile.refresh`.
- Call `sessions.compact`.
- Call `search.lexical`, `search.embedding`, or `search.combined`.
- Read file bodies. The one-pager is already the summary. File bodies are a tool call away.
- Start a dream or a decision.

The packet is safe to build on every turn. It is a few reads of one user's rows.

## How the application uses it

The library returns the value. It does not return a string prompt. Rendering is the application's, because the application owns the system prompt the packet is inserted into. A typical rendering names the five blocks and prints `generatedAt` on the one-pager. We do not ship that string, so two applications can render it without forking the library.

The tools are mounted beside the packet, not inside it. See [tools](tools.md).

## How it connects

Reads [profile](profile.md), [todos](todos.md), and [sessions](sessions.md). Does not read [files](files.md), [versioning](versioning.md), [search](search.md), [decision](decision.md), or [dreaming](dreaming.md).

Those systems affect the packet only the next time `assemble` runs, after the application has refreshed, compacted, or listed todos.

## Invariants

- Calling `assemble` twice with no writes in between returns the same packet, including the same `generatedAt`.
- `assemble` does not insert or update a row.
- The todos in the packet have no `body` field.
- The recap in the packet is the recap for the session id that was passed, or the empty recap.
