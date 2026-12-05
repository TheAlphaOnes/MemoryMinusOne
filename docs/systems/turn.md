# A turn

How the systems sit in one conversation. None of the side effects start because a message arrived. The application calls them, or it does not.

```
application                              library
───────────                              ───────

create the user, once                    users.create
set name, timezone, email                profile.setIdentity

when a chat starts
  sessions.open(session)           ──►   an empty file under sessions/, reliable false, no commit

on a turn
  messages stay here
  context.assemble(session)        ──►   identity, one-pager, todo index, the session directive, session id
  tools()                          ──►   list, read, grep, log, show, diff, todo_list, todo_read
  the answering model uses the packet and, when it needs more, the tools

when the application decides the chat should be folded
  sessions.compact(session, messages) ─► fills that same session file. Still not a commit.

when the application decides a turn is worth keeping
  decisions.decide(text, session)  ──►   a ticket. The session file is attached as an untrusted directive.
  decisions.apply(ticket)          ──►   one commit, or nothing if the ticket says drop or defer
                                           a ticket cannot write into sessions/

when the application decides to consolidate
  dream({ mode })                  ──►   commits: move a fact, rewrite a file
                                           and, in deep, drop a file or roll up a week
                                           and, in deep, drop and rollup

when the application wants the one-pager caught up
  profile.refresh()                ──►   replaces the cache
  or dream({ refreshProfile: true })
```

## Who is allowed to write

| Store | Writers | Not writers |
| --- | --- | --- |
| Identity | `users.create`, `profile.setIdentity` | dream, decision, tools, context |
| Reliable file tree | `decisions.apply`, `dream` through versioning | tools, context, sessions, profile |
| Session files | `sessions.open`, `sessions.compact` | decision, dream, tools |
| History rows | versioning, called by apply and dream | everyone else |
| One-pager | `profile.refresh` | dream directly, tools, context |
| Recap | `sessions.compact` | decision, dream, tools |
| Todos | `todos.add`, `todos.complete` | dream, decision, default tools |
| Embeddings | search, after a commit or on first embedding query | the agent |

## What the answering model can see

On the turn: the packet, plus whatever `list`, `read`, `grep`, `log`, `show`, `diff`, `todo_list`, and `todo_read` return.

`grep` is keyword search. It will miss `Italian noodles I enjoy` on a dining file that only says pasta, and it will miss `pazta`. That is the probe image, not a defect in the tool. The application runs `search.embedding` or `search.combined` if it wants that miss covered, and it can mount its own tool for it. The default set does not.

Old wording, including a fact a dream has since corrected, is visible only if the model calls `log` and `show`. It is not in `grep`.

## Ordering that matters

- `decide` then `apply`. Reversing them is impossible. `apply` does not think.
- `open` when the chat starts. `compact` when the developer says it is ready. Neither files a durable memory.
- `decide` consumes the session directive and still does not write it. A durable file from that chat is a ticket the plugin actually returns.
- A dream with `refreshProfile` refreshes after its commits, so the page is not built from the pre-dream tree.
- `assemble` does not refresh, compact, or dream. If the application wants a fresh page on this turn, it refreshes first, then assembles.

## The smallest path that matches the dining story

1. Create the user and set identity.
2. `decide` on "I love pasta." The ticket stores `knowledge/preferences`, id `dining`, aliases including `pasta` and `takeout`.
3. `apply`. One commit.
4. `search.lexical("takeout")` ranks dining. `search.lexical("Italian noodles I enjoy")` does not.
5. The chat started with `sessions.open`. It ends with `sessions.compact`. The reliable tree does not change. `sessions/` now has the recap, marked unreliable.
6. The next turn `assemble`s and gets the recap plus identity. The model can `grep` pasta.
7. Later, `dream({ mode: "standard" })` generalizes the one-off wording. `show` on the parent still has it.
8. With an embedding model, `search.embedding("Italian noodles I enjoy")` can rank dining. Lexical still does not.

That story is the worked example in [the plan](../plan.md). The system files are the behavior each step is held to.
