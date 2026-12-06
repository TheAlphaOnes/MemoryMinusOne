# Memory Minus One API reference

Everything below is exported from `memory-minus-one` unless noted. Types marked "inferred" have no exported name.

## Package exports

| Export | Kind | Notes |
| --- | --- | --- |
| `createMemory(options)` | function | See below. |
| `ensureMemoryTables(db)` | `Promise<void>` | Creates missing `mmo_` tables and indexes. Safe to repeat. |
| `inspectMemoryTables(db)` | async | Reports missing tables and indexes; writes nothing. |
| `memoryTables` | value | The Drizzle table definitions. |
| `memoryTableNames`, `memoryIndexNames` | arrays | Names of the `mmo_` tables and indexes. |
| `formulaDecisionPlugin(rules)` | `DecisionPlugin` | Rules `{ test(input, session) => boolean, ticket }`, first match wins; no match returns `defer`. |
| `llmDecisionPlugin()` | `DecisionPlugin` | Uses the language model; `model_required` without one. |
| `systemOneDecisionPlugin(options?)` | `DecisionPlugin` | Decision model over HTTP. Options: `model`, `baseUrl` (default `http://127.0.0.1:11434`), `endpoint`, `apiKey`, `minConfidence` (0.25), `sectors`, `fileId`, `facts`, `supersedes`, `correctionWithoutTarget` ("defer" or "store"), `retries` (4), `retryDelayMs` (500), `fetch`. |
| `layaDecisionModel` | string | Default decision model id. |
| `routedSectors` | `DurableSector[]` | Sectors the system-one plugin may choose by default. |
| `durableSectors` | `Record<DurableSector, Kind>` | The ten durable sectors mapped to kinds. |
| `sessionSector` | `"sessions/"` | |
| `MemoryError` | class | `error.code: MemoryCode`. |
| `memoryCodes` | array | All codes. |
| types | | `DecisionInput`, `DecisionPlugin`, `DecisionTicket`, `SessionDirective`, `SystemOneDecisionOptions`, `DreamMode`, `MemoryCode`, `MemoryTools`, `EmbeddingModel`, `LanguageModel`, `SearchHit`, `SearchOptions`, `DurableSector`, `Kind`, `ScreenResult`, `Sector`. |

## createMemory

```ts
createMemory(options: {
  db: MemoryDatabase;                                   // a Drizzle Postgres database
  decision?: DecisionPlugin;                            // default plugin for decisions.decide
  models?: { language?: LanguageModel; embedding?: EmbeddingModel };
  search?: { embeddingMaxChars?: number };              // default 5000
}): {
  users: {
    create(input: { id: string; name: string | null; timezone: string | null; email: string | null }): Promise<UserRow>; // user_exists
    get(userId: string): Promise<UserRow>;              // unknown_user
    delete(userId: string): Promise<void>;              // erases everything the user owns; unknown_user
  };
  for(userId: string): Promise<UserHandle>;             // unknown_user
}
```

Sectors: `entities/people/`, `entities/orgs/`, `knowledge/facts/`, `knowledge/preferences/`, `knowledge/decisions/`, `comms/phone/`, `timeline/daily/`, `timeline/weekly/`, `workstreams/active/`, `workstreams/completed/`, plus `sessions/` (recaps, unreliable).

## User handle

### files

```ts
files.list(path?: string): Promise<Array<{ type: "directory"; path: string } | { type: "file"; id: string; path: string; kind: string; reliable: boolean }>>
files.read(id: string): Promise<{ id; path; kind; aliases: string[]; facts: string[]; links: string[]; reliable: boolean; markdown: string }>  // unknown_file
```

### history

```ts
type Commit = { id: string; parentId: string | null; actor: "decision" | "dream" | "developer"; message: string; createdAt: string; fileIds: string[] };
type FileView = { id: string; path: string; kind: string; aliases: string[]; facts: string[]; links: string[]; removed: boolean; markdown: string };
history.log(): Promise<Commit[]>                                        // newest first
history.show(commit: string, fileId?: string): Promise<{ commit: Commit; files: FileView[] }>   // unknown_commit, unknown_file
history.diff(commit: string): Promise<{ commit: Commit; changes: Array<{ fileId: string; before: FileView | null; after: FileView | null }> }>
```

There is no revert; write the old facts back with a `correct` ticket.

### search

```ts
type SearchHit = { fileId: string; section: string; kind: string; reliable: boolean; score: number; lexical?: number; embedding?: number };
search.lexical(query: string, opts?: { limit?: number; includeUnreliable?: boolean }): Promise<SearchHit[]>   // limit default 20; invalid_query on empty
search.embedding(query: string, opts?: { model?: EmbeddingModel; limit?: number; includeUnreliable?: boolean }): Promise<SearchHit[]>   // embedding_required
search.combined(query: string, opts?: { model?: EmbeddingModel; limit?: number; includeUnreliable?: boolean; weights?: { lexical: number; embedding: number } }): Promise<SearchHit[]>   // default weights 0.5/0.5; invalid_weights
```

Lexical scores: id 1, alias 0.75, sector 0.5, shared words up to 0.25.

### decisions

```ts
type DecisionTicket = {
  action: "store" | "drop" | "correct" | "defer";
  sector?: string; title?: string; fileId?: string;
  facts?: readonly string[]; aliases?: readonly string[]; links?: readonly string[];
  supersedes?: string; reason: string;                  // reason always required
};
decisions.screen(text: string): { keep: true } | { keep: false; reason: "empty" | "no_content" }   // sync, free
decisions.decide(
  input: { source: "turn" | "session" | "developer"; text: string; sessionId?: string; occurredAt?: string },
  call?: { model?: LanguageModel; plugin?: DecisionPlugin },
): Promise<DecisionTicket>                              // plugin_required, model_required, invalid_ticket
decisions.apply(ticket: DecisionTicket): Promise<{ commitId: string | null; parentId?: string | null }>
```

Ticket rules:

- `store`: needs `sector`, at least one fact, and `fileId` or `title` (slugged). Errors: `file_exists`, `unknown_sector`, `broken_link`.
- `correct`: needs `supersedes` (a file id in HEAD) and at least one fact. `facts` replaces the whole list. Omitted `aliases`, `links`, `sector` keep current values. Errors: `unknown_file`.
- `drop`, `defer`: write no commit, return `{ commitId: null }`. The decision row is still recorded.
- Any ticket aimed at `sessions/` is `invalid_ticket`. Links must point at existing files.
- A plugin: `{ decide(input: DecisionInput, ctx: { model?: LanguageModel; session: SessionDirective | null }): Promise<DecisionTicket> }`. `DecisionInput` is the input above plus `userId`.

### sessions

```ts
type ChatMessage = { id?: string; role: string; content: string };
type Recap = { sessionId: string; openedAt: string | null; writtenAt: string | null; fromMessageId: string | null; toMessageId: string | null; anchors: string[]; openLoops: string[]; identifiers: string[]; completed: string[] };
sessions.compact(input: { sessionId: string; messages: ChatMessage[]; model?: LanguageModel; fromMessageId?: string; toMessageId?: string; startedAt?: string }): Promise<Recap>   // model_required, invalid_recap
sessions.read(sessionId: string): Promise<Recap>        // never compacted: empty lists, null times
sessions.list(): Promise<Array<{ sessionId: string; openedAt: string | null; writtenAt: string | null; anchors: string[] }>>   // newest first
sessions.transcript(sessionId: string, options?: { offset?: number; limit?: number }): Promise<{ sessionId: string; total: number; offset: number; messages: ChatMessage[] }>   // limit default 50, max 200
```

### dream

```ts
dream(input: { mode: "light" | "standard" | "deep"; model?: LanguageModel; refreshProfile?: boolean }): Promise<{
  committed: Array<{ op: "move" | "rewrite" | "drop" | "rollup"; commitId: string }>;
  rejected: Array<{ op: "move" | "rewrite" | "drop" | "rollup"; code: MemoryCode }>;
}>
```

`light` reads files changed since the last dream; `standard` and `deep` read the whole tree. `light` and `standard` allow `move` and `rewrite`; `deep` adds `drop` and `rollup`. A malformed model answer throws `invalid_dream` and writes nothing.

### profile

```ts
type Profile = { identity: { name: string | null; timezone: string | null; email: string | null }; onePager: { life: string | null; autonomy: string | null; voice: string | null; generatedAt: string | null } };
profile.get(): Promise<Profile>
profile.setIdentity(input: { name: string | null; timezone: string | null; email: string | null }): Promise<Profile>   // send the whole identity
profile.refresh(input?: { model?: LanguageModel }): Promise<Profile>   // model_required, invalid_profile; not a commit
```

### todos

```ts
todos.list(): Promise<Array<{ id: string; owner: string; title: string; status: "pending" | "done" }>>
todos.read(id: string): Promise<TodoRow>                // body and timestamps; unknown_todo
todos.add(input: { title: string; body?: string; owner: string }): Promise<TodoRow>   // invalid_todo on empty title
todos.complete(id: string): Promise<TodoRow>
```

### context

```ts
context.assemble(input: { sessionId: string }): Promise<{
  identity: { name: string | null; timezone: string | null; email: string | null };
  onePager: { life: string | null; autonomy: string | null; voice: string | null; generatedAt: string | null };
  todos: Array<{ id: string; owner: string; title: string; status: "pending" | "done" }>;
  recap: { anchors: string[]; openLoops: string[]; identifiers: string[]; completed: string[]; writtenAt: string | null };
  sessionId: string;
}>
```

No model call, no write.

### tools

```ts
tools(): MemoryTools
```

| Tool | Input | Returns |
| --- | --- | --- |
| `list` | `{ path?: string }` | as `files.list` |
| `read` | `{ id: string }` | as `files.read` |
| `grep` | `{ query: string; limit?: number }` | lexical hits plus `text` (facts joined, cut at 400 chars) |
| `search` | `{ query: string; limit?: number }` | combined hits plus `text`; present only with an embedding model |
| `log` | `{ limit?: number }` | as `history.log` |
| `show` | `{ commit: string; fileId?: string }` | as `history.show` |
| `diff` | `{ commit: string }` | as `history.diff` |
| `todo_list` | `{}` | as `todos.list` |
| `todo_read` | `{ id: string }` | as `todos.read` |
| `sessions` | `{ id?: string; detail?: "gist" \| "full"; offset?: number; limit?: number }` | no id: `sessions.list`; id: recap, or transcript page for `full` |

A MemoryError from a read comes back as `{ error: code }`; other errors throw.

## Error codes

`unknown_user`, `user_exists`, `unknown_file`, `unknown_commit`, `unknown_todo`, `unknown_sector`, `unsupported_dialect`, `file_exists`, `invalid_file`, `broken_link`, `model_required`, `embedding_required`, `plugin_required`, `invalid_ticket`, `invalid_dream`, `invalid_recap`, `invalid_profile`, `invalid_todo`, `invalid_query`, `invalid_weights`.

## Tables

`mmo_user`, `mmo_commit`, `mmo_file_revision` (insert-only), `mmo_head`, `mmo_session_recap`, `mmo_todo`, `mmo_profile`, `mmo_embedding`, `mmo_decision`.
