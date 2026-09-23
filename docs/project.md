# Memory Minus One

Memory Minus One is one installable library. An application passes a Drizzle database and, when it wants model work, an [AI SDK](https://ai-sdk.dev) model. The library stores one user's memory as files in that database, keeps its own history of those files, and gives the agent tools to read them.

It is not Instinct, and it is not Supermemory. The shape of the memory comes from a public reconstruction of Instinct. The storage, the history, the decision step, and the dreaming step are ours.

Framework adapters (Next.js, Nuxt, and the rest) are a different package, later. This package stays framework-free.

## What the Instinct images show

The notes in `.context/instinct-memory-system/` are a saved post, [Dhravya Shah, 21 Sep 2026](https://x.com/DhravyaShah), plus six images. The post says some of it is reconstructed and may be wrong. The images are the part worth treating as evidence. Four of them carry the design. The other two do not.

| Image | What it is | What we take from it |
| --- | --- | --- |
| `HSrVXAqacAEIWb9_MB0l.jpg` | The accessible tree | The default sectors, below. This is the copy the agent could actually list. |
| `HSrTZ7dawAAwNll_MB0l.jpg` | What is injected at the start of a turn | Five blocks, with rough sizes. Several of them had no timestamp. |
| `HSrb6j4a8AAcdyM_MB0l.jpg` | Search probes | Alias and keyword hits work. A paraphrase and a typo do not. |
| `HSrZZdVb0AAU2W6_MB0l.jpg` | Four real revisions | Consolidation is not "append a line". It moves, shortens, redacts, and corrects. |
| `HSrivSDa4AAFE4V_MB0l.jpg` | Title card | Nothing structural. |
| `HSrglDwasAEa7tc_MB0l.jpg` | A Supermemory snippet that imitates Instinct | Not our design. We do not call Supermemory, and we do not take that API. |

The post also says Instinct's own README mentioned `timeline/raw`, `timeline/hourly`, and `timeline/monthly`, and that those directories were **not** in the copy the agent could see. We follow the image, not the unread README. Daily and weekly are the timeline sectors we ship. Hourly, raw, and monthly are not invented up front.

### The tree the agent could list

| Path | What lives there |
| --- | --- |
| `entities/people/` | People and their relationships |
| `entities/orgs/` | Organizations |
| `knowledge/facts/` | Durable facts |
| `knowledge/preferences/` | Preferences |
| `knowledge/decisions/` | Decisions and the context around them |
| `comms/phone/` | Conversation digests |
| `timeline/daily/` | One day's events |
| `timeline/weekly/` | One week's events |
| `workstreams/active/` | Work still open |
| `workstreams/completed/` | Work that is finished |

These are the built-in sectors. A decision plugin may file into one of them. Adding a sector later is a new path, not a change to the search or history code.

### What the answering model is handed

From the context-block image. Sizes are that one snapshot, not a budget we copy.

| Block | Reported contents | Reported size | Timestamp in that snapshot |
| --- | --- | --- | --- |
| Identity profile | Name, timezone, account email | Tiny | None |
| Memory one-pager | Life context, autonomy calibration, channel communication style | About 4,250 tokens, derived from the files, refreshed on the order of a day | No generation timestamp |
| Active todos | Ids, owner markers, titles. The body of a todo is not inlined. | About 25 pending, 7 in progress | None |
| Compaction recap | Conversation anchors, open loops, exact identifiers, completed work | About 8,750 tokens. That recap covered 19 Sep, and was labeled as written at compaction | Written at compaction |
| Session identifier | The current chat session | One id | — |

The post's diagram matches this. The live conversation is supplied by the caller. Next to it, the model receives the profile, the one-pager, the compaction recap, and the todo index. Anything else it needs, it reads with tools.

Instinct left the one-pager without a generation time. A stale page then has to be noticed from dates buried in the prose. We store `generatedAt` on the one-pager and return it in the context packet, so the caller can show the model how old the page is.

### What search actually did

From the query image. This is keyword search over names, aliases, and file text. There is no vector index in Instinct.

| Query | Result |
| --- | --- |
| `pasta` | The dining file ranked first |
| `takeout` | The dining file ranked first. `takeout` is an alias, not a word that has to appear as the fact itself. |
| `Italian noodles I enjoy` | No hits at limit 5 or limit 50 |
| `pazta` | No hits |
| A known person's name, `my gf`, `romantic partner` | The same person ranked first |
| That person's name with an extra character | The same person ranked first |

So aliases are why `takeout` and `my gf` hit. A paraphrase does not hit. A one-character typo on an ordinary word does not hit. An extra character on a name still ranked the person first, which is a weak, uneven fuzziness, not a search mode we should pretend is designed.

We keep that lexical search. We add a second channel, embeddings through an AI SDK embedding model, for the miss that `Italian noodles` demonstrates. The caller can run either channel alone, or ask for both and get one combined ranking. Lexical search does not require an embedding model, and it does not require a vector index.

### What a consolidation revision actually did

From the revision image. Each row is a reported commit, not an append.

| Revision | What changed |
| --- | --- |
| `c12e56c` | Moved a pending transfer detail off a person record and onto a workstream |
| `59b7f36` | Shortened a narrative and turned a single example into a broader trait |
| `61fb47e` | Replaced literal one-time codes with generic wording |
| `7e9e1c2` | Replaced a travel-fee claim with a correction |

Those four operations are the acceptance bar for dreaming: move a fact to the sector it belongs in, shorten and generalize, redact a one-time secret, and correct a fact that was wrong. Old text stays in history. The current tree shows the corrected file.

The post adds the surrounding rules, which match the image:

- Files have a path and also a stable id.
- The kinds seen on the records were `preference`, `person`, `organization`, and `conversation`. The tree has more sectors than those four kinds. Kind and path are different fields.
- A file is a list of facts, not an essay. Related files are connected with `[[id]]` links, so the tree is also a graph.
- Aliases sit on the file so keyword search has something to hit.
- The answering agent does not write memory. A separate pass does.
- An explicit "this is not happening" can be dropped on that pass. A dated plan ("exams this weekend") stays until a pass decides it is over. Nothing decays on a timer by itself.
- Instinct ran that pass about once a day, and would refuse to compact past a token ceiling. We do not run it on a timer. The application calls it.

A file, as reported, looks like this. Ours renders to the same shape. The columns live in our tables. Markdown is the view the tools return.

```markdown
---
id: dining
type: preference
aliases: [food, lunch, restaurants, takeout, delivery, dining]
---
- **Pasta:** Loves pasta; stated on 2026-09-15.
- Related: [[some-record-id]]
```

## The pieces

Each piece below is a module. It does the one job in its section. It does not reach into another module's tables or private functions. The public function of a module is the only door.

### Users

The library owns the user row. Every read, write, search, dream, and compaction takes a user id and refuses to run without one. There is no ambient user and no search across users.

A user row holds the identity profile from the context image: display name, timezone, account email. That block is small and the application sets it. Dreaming does not invent it.

Connects to everything. Nothing that touches stored memory is reachable except through a user.

### Schema

Drizzle table definitions, all prefixed `mmo_`. The prefix is how we sit inside an application database without colliding with tables the application already has.

The application gets two things and no more:

- the table objects, so it can see exactly what we create
- `ensureMemoryTables`, which creates a missing `mmo_` table and does nothing else

We never drop, rename, or alter a table that is not ours. We do not hand the application a Drizzle Kit config pointed at their whole database. Generating and applying our tables is a function they call, not a side effect of constructing the client.

Postgres is the dialect the first adapter promises. Modules do not import Drizzle. They talk to a small database port. The Drizzle adapter is the only file that knows what a Drizzle instance is. Another dialect is a new adapter, not a rewrite.

Connects to every module that stores something, only through the port.

### Virtual files

The current tree for one user. A file has an id, a path in one of the sectors above, a kind, aliases, a list of facts, and links by id. Reading a file returns the markdown view.

This is the current revision only. Writing a file is not an update in place. A write goes to versioning and produces a new commit. The virtual-file module is the view of `HEAD`.

Session compactions are not files in this tree. They are a different store. Dreaming may later propose a durable fact that came out of a conversation. That proposal goes through a decision ticket. The compaction itself stays a session record.

Connects to versioning (the tree is `HEAD`), search (the text and aliases it ranks), tools (what `read` and `list` return), and dreaming (the tree a dream edits).

### Versioning

Our own history, with git's words and none of git's program. We do not shell out to `git`, and we do not read a `.git` directory.

What we implement:

| Word | Meaning here |
| --- | --- |
| commit | One saved change to a user's tree. It has a parent, a short message, an actor, and a time. |
| actor | Who made it: `decision`, `dream`, `developer`, or `correction`. |
| log | The commits for this user, newest first. |
| show | The tree, or one file, as of a commit. |
| diff | What one commit changed. |

We do not implement branches, remotes, merge, rebase, or tags. One line of history per user. History is append-only. Forgetting and correcting are new commits. The previous file is still `show`able.

The four revisions in the image are the kind of commit messages dreaming produces. They are not a special case in the history module. History stores whatever commit it is given.

Connects to virtual files (every mutation is a commit), tools (the git-shaped read tools), and dreaming (a dream ends as one or more commits).

### Decision

A pluggable step that runs **before** anything is written. The application, or a plugin, answers two questions: does this belong in memory at all, and if it does, which sector and kind.

The plugin does not write. It returns a ticket. The core checks the ticket and, only for `store` or `correct`, applies it as one commit.

```ts
type DecisionInput = {
  userId: string
  source: "turn" | "session" | "developer"
  text: string
  sessionId?: string
  occurredAt?: string
}

type DecisionTicket = {
  action: "store" | "drop" | "correct" | "defer"
  sector?: string
  type?: "preference" | "person" | "organization" | "conversation" | "fact" | "decision" | "timeline" | "workstream"
  title?: string
  facts?: string[]
  aliases?: string[]
  links?: string[]
  supersedes?: string
  reason: string
}
```

`sector` is a path prefix from the tree, such as `knowledge/preferences`. `supersedes` is the file id a correction replaces. `reason` is kept on the commit.

Two plugins ship with the library:

- an LLM plugin, which calls the AI SDK language model the caller passed
- a rule plugin, which matches the caller’s own predicates and does not call a model

A third plugin is any object with the same `decide` function. The core does not special-case the built-ins.

`decide` and `apply` are separate calls. Deciding does not write. Applying does not think.

Connects to versioning (apply is a commit) and to dreaming (a dream may file its own tickets through the same apply path, so a move and a correction look like every other commit).

### Dreaming

A consolidation pass, modeled on the revision image and on what sleep does to a day: put a memory in the place it belongs, shorten what got long, drop what was incidental, and correct what was wrong.

The application calls it. The library does not schedule it, and there is no mode in which it runs because time passed. Instinct's daily job is the behavior we are copying, not the trigger.

The caller picks the effort:

| Mode | What it reads | What it is allowed to do |
| --- | --- | --- |
| `light` | Commits since the last dream, and the current one-pager | Shorten, redact a one-time secret, fix an obvious wrong sector |
| `standard` | The current tree | Everything in `light`, plus generalize an example into a trait, and write dated corrections |
| `deep` | The current tree and the history it needs | Everything in `standard`, plus timeline rollups and explicit drops |

The pass uses the AI SDK language model the caller passed on that call. Its output is a list of operations. Each operation becomes a commit through the same apply path as a decision ticket. A dream cannot update a row by hand.

The four rows in the revision image are the tests for this module: a move from person to workstream, a compression that generalizes, a redaction of one-time codes, and a correction of a wrong claim.

Connects to virtual files and versioning for the edits, and to the one-pager when the caller asks the dream to refresh it. It does not talk to the answering agent's tools.

### Sessions

A session is one conversation. It is not a memory file and it is not trusted as a durable fact.

When the application says the conversation is ready (the chat ended, or the context is full, or whenever the application chooses), it calls compact and passes the messages. The library asks the language model for a recap with the four parts from the image:

- conversation anchors
- open loops
- exact identifiers worth keeping verbatim
- completed work

The recap stores which session it belongs to, when it was written, and the message range it covers. The next time the application assembles context for that session, the recap is included. The answering model does not write the recap itself unless the application explicitly asks it to. Default is: the application calls `sessions.compact`.

Compaction never writes the virtual tree. Promoting something out of a recap into a real file is a decision ticket, made by the application or by a dream.

Connects to context assembly (the recap is one of the five blocks) and to nothing in the file tree.

### Profile

Two different documents, because the image splits them.

**Identity** is name, timezone, and email. The application writes it on the user. It is not generated.

**The one-pager** is generated. It has the three sections from the image and nothing else we invent: life context, autonomy calibration, channel communication style. It is a cache derived from the files. It has `generatedAt`. Refreshing it is `profile.refresh`, or the tail of a dream when the caller asks for that. It is not refreshed because a turn started.

Connects to virtual files as its source, and to context assembly as two of the five blocks.

### Todos

A separate list, because the image treats it as separate. The injected view is id, owner, and title only. The body is loaded with a todo tool, the same split Instinct used.

The default agent tools can list and read todos. Creating and completing a todo is an application call. The application can mount write tools if it wants the agent to manage the list. We do not mount those by default, consistent with memory being read-only for the answering model.

Todos are not memory files and dreaming does not rewrite them.

Connects to context assembly (the index) and to tools (the body).

### Search

Two channels, one optional combiner.

**Lexical.** Case-insensitive match over id, path, aliases, and fact text. Ranking is ours and documented: an exact alias or id outranks a path match, which outranks a body match. This is the channel that makes `pasta`, `takeout`, and `my gf` behave like the image. It does not promise to hit `Italian noodles` or `pazta`. That miss is honest.

**Embedding.** Optional. The caller passes an AI SDK embedding model. We store one vector per file, in an `mmo_` table, as an array of numbers. We do not require pgvector or any other vector index. Similarity is computed over that user's files. A single user's memory is small enough for that. A real index can sit behind the same function later without a new public API.

**Combined.** Runs both, then merges the scores with weights the caller can set. If no embedding model was given, combined search fails with a typed error rather than quietly returning lexical results. The caller who wants lexical calls lexical.

Each function is usable on its own. Search does not write.

Connects to virtual files for the text, and to tools so the agent can call the same search the application can call.

### Tools

AI SDK tool objects over the virtual tree. They are read-only.

| Tool | Job |
| --- | --- |
| `list` | List a directory in the tree |
| `read` | Read one file as markdown |
| `grep` | Lexical search |
| `log` | Commit history |
| `show` | A file or the tree at a commit |
| `diff` | The patch of one commit |
| `todo_list` | Id, owner, title |
| `todo_read` | The body of one todo |

There is no write tool in the default set. There is no shell. The model is not given a way to run git the program, because there is no git directory. `log`, `show`, and `diff` are the git-shaped tools, and they call our versioning module.

Connects to virtual files, versioning, lexical search, and todos. The application spreads the returned tools into an AI SDK `generateText` or `streamText` call.

### Context

Assembles the packet for one turn. It does not search and it does not call a model.

The packet is the five blocks from the image, plus the dates Instinct omitted:

1. Identity profile
2. One-pager, with `generatedAt`
3. Todo index, not the bodies
4. Compaction recap for the session id the caller passed, if one exists
5. That session id

The current conversation is not in the packet. The application already has it.

Connects to profile, todos, and sessions. It is the read side of those three. It does not touch decision or dreaming.

## How a turn fits together

```
application                         library
───────────                         ───────
messages it already has
        │
        ├─ context.assemble(user, session) ──► identity, one-pager, todos, recap, session id
        │
        ├─ tools(user) ──► list, read, grep, log, show, diff, todo_list, todo_read
        │
        └─ the model answers, using the packet and, if it needs more, the tools

later, when the application decides the chat is ready
        └─ sessions.compact(user, session, messages) ──► a recap, not a memory file

later, when the application decides a turn is worth keeping
        ├─ decisions.decide(...) ──► a ticket
        └─ decisions.apply(ticket) ──► one commit, or nothing if the ticket says drop or defer

later, when the application decides to consolidate
        └─ dream(user, { mode }) ──► commits of the four kinds in the revision image
```

The library never starts the dream, the compaction, or the decision because a message arrived. The application does.

## What we are not taking from the notes

The last image is a Supermemory client: buckets, `memories.add` on a daily document id, and their search. That is a different product. Our versioning is commits in our own tables. Our files are the files, not documents assembled on read from someone else's graph. Our dreaming runs when the application calls it, with an effort mode, and its edits are ordinary commits.
