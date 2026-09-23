# Sessions

A session is one conversation between the application and its agent. The library does not own the messages. It owns the recap the application asks for when that conversation should be folded down.

A recap is not a memory file. It is not searched as a fact. It is not trusted. It is the compaction block from the Instinct context image: what the model needs so it does not re-read the whole chat.

It is separate so a summary of a conversation cannot be mistaken for something the user asked us to remember.

## When it is written

The application calls compact. We do not watch the chat, we do not compact because a token count crossed a line, and we do not compact because a new session started. Instinct stopped compacting past a ceiling. That ceiling belonged to their harness. The application can keep that policy itself. The library just runs when called.

```ts
await user.sessions.compact({
  sessionId,
  messages,
  model,
})

await user.sessions.read(sessionId)
```

`sessionId` is the application's id. We store it. We do not invent a second one.

`messages` is the slice the application wants summarized. We do not fetch messages from anywhere. If the application sends the whole chat, the recap covers the whole chat. If it sends the tail since the last compact, the recap covers that tail, and the previous recap is replaced rather than merged. Merging is the model's job only if the application included the previous recap in `messages`. We do not secretly prepend it.

`model` is an AI SDK language model. No model, `model_required`, nothing stored.

## What is stored

One row in `mmo_session_recap` per user and session. A later compact for the same session replaces it. Recaps are not versioned. If the application needs the old recap, it keeps it. History is for memory files.

| Field | Meaning |
| --- | --- |
| `sessionId` | The application's conversation id |
| `writtenAt` | When this compact finished |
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
- It does not create a file under `comms/phone/` or `timeline/daily/`. Those are durable sectors. A conversation digest gets there only if something files a ticket.

Promoting a line out of a recap into the tree is a separate call the application makes: `decisions.decide` with `source: "session"` and the line as `text`, then `apply`. A dream may also notice a durable fact the next time it reads files, but it does not read recaps unless we later add that on purpose. The first version keeps dreams off the session store. A recap is untrusted, and dreaming treats its input as memory.

## Read

`read` returns the recap or a typed empty: no anchors, no loops, no identifiers, no completed work, and no `writtenAt`. An unknown session is empty, not `unknown_session`. The application uses session ids we have never seen, on the first turn, and that is not an error.

[context](context.md) uses this empty. A missing recap is an empty block in the packet.

## How it connects

- [context](context.md) puts `read(sessionId)` into the packet as the compaction block, next to the session id.
- Nothing else reads the recap.
- The answering agent does not have a compact tool in the default set. See [tools](tools.md). Compaction is an application call. The application can wrap `sessions.compact` in its own tool if it wants the agent to trigger it. That wrapper is the application's. It is not in `user.tools()`.

## Invariants

- After `compact`, `files.list` is unchanged.
- After a failed parse, `read` returns the previous recap.
- `read` for user A never returns user B's session, even if the session id string matches.
