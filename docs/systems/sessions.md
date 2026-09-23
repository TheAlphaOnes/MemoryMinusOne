# Sessions

A session is one conversation between the application and its agent. The library does not own the messages. It owns the compacted summary of that conversation.

That summary is a file in the virtual filesystem, under `sessions/`, with kind `session` and `reliable: false`. It is a special type on purpose. A chat summary is not a fact, and a later memory write must not treat it as one. Search can still find it, and every hit from it carries the section `sessions/` and `reliable: false`. See [search](search.md) and [files](files.md).

It is not a commit. `open` and `compact` do not move `mmo_head`. Dreaming and profile refresh skip this section. The answering model still consumes the summary on the next turn, through the context packet.

## When it is written

The developer calls `open` when a chat starts, and `compact` when that chat should be folded. We do not watch the chat, we do not compact because a token count crossed a line, and opening a session does not compact it. Instinct stopped compacting past a ceiling. That ceiling belonged to their harness. The application can keep that policy itself. The library just runs when called.

```ts
await user.sessions.open({ sessionId })

await user.sessions.compact({
  sessionId,
  messages,
  model,
})

await user.sessions.read(sessionId)
```

The developer calls `open` when a chat starts. That creates the empty `sessions/` file. The developer calls `compact` when the chat is ready to be folded (it ended, the context filled, or whenever they choose). The library does not do either because a message arrived.

`sessionId` is the application's id. We store it. We do not invent a second one. `open` on an id that already exists returns the existing file and writes nothing.

`messages` is the slice the application wants summarized. We do not fetch messages from anywhere. If the application sends the whole chat, the recap covers the whole chat. If it sends the tail since the last compact, the recap covers that tail, and the previous recap is replaced rather than merged. Merging is the model's job only if the application included the previous recap in `messages`. We do not secretly prepend it.

`model` is an AI SDK language model. No model, `model_required`, nothing stored.

## What is stored

One row in `mmo_session_recap` per user and session. `open` inserts it, with empty recap fields and `openedAt`. A later compact replaces the recap fields and sets `writtenAt`. Recaps are not versioned. If the application needs the old recap, it keeps it. History is for reliable files.

| Field | Meaning |
| --- | --- |
| `sessionId` | The application's conversation id. This is also the file id under `sessions/`. |
| `openedAt` | When the developer opened the chat |
| `writtenAt` | When the latest compact finished. Empty until then. |
| `fromMessageId`, `toMessageId` | The range the application labeled, if it passed ids. Empty if it did not. |
| `anchors` | The few facts the rest of the chat hangs off |
| `openLoops` | Things the conversation left unfinished |
| `identifiers` | Exact strings worth keeping verbatim: ids, dates, names, amounts |
| `completed` | Work the conversation finished |

Those four parts are the recap in the context image, which was about 8,750 tokens in that one snapshot and covered a day. We do not enforce 8,750. We ask the model for the four parts and store what it returns after parsing. If parsing fails, nothing is written and the previous recap stays, with `invalid_recap`.

`identifiers` stay verbatim. The prompt says not to paraphrase them. An identifier that is paraphrased is a bad recap, and the application can compact again. We do not try to detect paraphrase in code.

## What compact does not do

- It does not insert into `mmo_head`.
- It does not call [decision](decision.md).
- It does not call [dreaming](dreaming.md).
- It does not update the one-pager.
- It does not create a file under `comms/phone/` or `timeline/daily/`. Those are durable sectors. A conversation digest gets there only if a decision ticket says so.
- It does not mark the session file reliable.

If `compact` is called for a session that was never opened, it opens it and then writes the recap. The developer was supposed to call `open` when the chat started. Compact still does the right write rather than failing closed on a forgotten open.

Promoting a line out of a recap into a reliable file is a separate call: `decisions.decide` with `source: "session"`, then `apply`. `decide` is given the session summary as an untrusted directive. It is not copied into the ticket by the core. See [decision](decision.md). Dreaming does not read `sessions/`.

## Read

`read` returns the recap or a typed empty: no anchors, no loops, no identifiers, no completed work, and no `writtenAt`. A session that was opened but not compacted is that empty recap plus `openedAt`. A session that was never opened is empty too, not `unknown_session`. The first turn is not an error.

[context](context.md) uses this empty. A missing recap is an empty block in the packet. The block is still the session directive: this is what the model consumes when the user sends the next message.

## How it connects

- [context](context.md) puts `read(sessionId)` into the packet as the compaction block, next to the session id. That is the consume-on-the-next-turn path.
- [decision](decision.md) loads the same recap when `decide` is called with that `sessionId`. That is the consume-while-writing path. The recap is context for the ticket. It is not the thing being stored.
- [files](files.md) `list("sessions")` and `read` show this row as the special file.
- [search](search.md) may hit it, always with `section: "sessions/"` and `reliable: false`.
- The answering agent does not have a compact tool in the default set. See [tools](tools.md). Compaction is an application call. The application can wrap `sessions.compact` in its own tool if it wants the agent to trigger it. That wrapper is the application's. It is not in `user.tools()`.

## Invariants

- After `compact`, `mmo_head` is unchanged. `files.list("sessions")` does show the session.
- After `open`, there is still no commit.
- After a failed parse, `read` returns the previous recap.
- `read` for user A never returns user B's session, even if the session id string matches.
