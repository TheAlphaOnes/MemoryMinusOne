# Decision

Decision is the step that runs before a new memory is written. It answers two questions and stops: should this be stored at all, and if yes, in which sector, as which kind of file.

It is separate so the choice of model, rule, or third-party plugin cannot leak into storage. A plugin returns a ticket. It does not see the database port. Applying a ticket is a different call, and it does not call a model.

Instinct does this inside a daily background pass. We keep the judgment, and we let the application run it whenever it wants: after a turn, after a session, or not at all.

## The two calls

```ts
const ticket = await user.decisions.decide(input, { model })
await user.decisions.apply(ticket)
```

`decide` does not write a file and does not write a commit. It may write the ticket row when `apply` runs. It does not write that row either. Returning a ticket is pure with respect to the tree.

`apply` does not call a model. It validates the ticket and either commits or refuses.

A helper that does both is not part of the public surface. The application sequences them. That is the point of the split: the application can show the ticket, drop it, or store it, without the library having already written.

## Input

```ts
type DecisionInput = {
  userId: string
  source: "turn" | "session" | "developer"
  text: string
  sessionId?: string
  occurredAt?: string
}
```

`text` is the material to judge. For a turn, that is the turn, or the slice the application cares about. We do not read the application's message store. If we were not given it, it is not an input.

When `sessionId` is set, `decide` loads that session file and passes it to the plugin as `session`. The plugin consumes it while judging. It is a directive, not a fact: `reliable` is false, and the core does not copy the recap into the ticket. A plugin that stores a sentence has to put that sentence in `facts` because the new text supports it, not because the recap said it. If the session was never opened and never compacted, `session` is null.

`source` tells the plugin where the text came from. It does not change validation.

`occurredAt` is when the thing happened, if the application knows. The plugin may put that date into a fact. We do not default it to "now" inside the fact text, because a backfilled conversation would be misdated.

## Ticket

```ts
type DecisionTicket = {
  action: "store" | "drop" | "correct" | "defer"
  sector?: string
  title?: string
  fileId?: string
  facts?: string[]
  aliases?: string[]
  links?: string[]
  supersedes?: string
  reason: string
}
```

`reason` is required on every action. It is stored on `mmo_decision` and copied into the commit message when a commit happens. A ticket with an empty reason is `invalid_ticket`.

### What each action must carry

| Action | Required besides `reason` | What `apply` does |
| --- | --- | --- |
| `store` | `sector`, `fileId` or `title`, at least one fact | One commit. Creates the file. Fails with `file_exists` if `fileId` already exists. |
| `correct` | `supersedes` (an existing file id), at least one fact | One commit. Replaces that file. The previous revision stays in history. |
| `drop` | nothing else | No commit. The ticket row records the drop. |
| `defer` | nothing else | No commit. The application may ask again later. We do not keep a queue. |

`sector` is a durable path from [files](files.md). `sessions/` is not one of them. A ticket with sector `sessions/` is `invalid_ticket`. Session files are written only by [sessions](sessions.md). Anything else unknown is `unknown_sector`. A ticket does not name a kind. The sector fixes it (`knowledge/preferences/` is always `preference`), so asking for both would only add a way for them to disagree. A `type` key from an older caller is dropped.

If `fileId` is omitted on `store`, `apply` derives it from `title`: lowercase, spaces to hyphens, strip anything that is not a letter, number, or hyphen. If that id already exists, `apply` fails with `file_exists` rather than overwriting. Overwriting an existing id is `correct`, which has to name it.

`links` are checked the way [files](files.md) checks them. A missing target is `broken_link` and nothing is written.

`aliases` are stored as given. The plugin is responsible for including the words a later keyword search should hit. The dining example needs `pasta` and `takeout` on the ticket if those queries are supposed to hit. The core does not invent aliases.

## Plugins

```ts
type DecisionPlugin = {
  decide(input: DecisionInput, ctx: { model?: LanguageModel }): Promise<DecisionTicket>
}
```

The core calls `plugin.decide` and then validates. It does not trust the plugin's types at runtime. Model output is parsed into the ticket union or rejected with `invalid_ticket`.

Two plugins ship with the library.

**Formula plugin.** No model. The developer supplies a formula: a function from the input and the attached session to a ticket, or a list of predicates the built-in runs in order. The first match wins. This is the path that files "I love pasta" into `knowledge/preferences` in tests without a network call. If nothing matches, the plugin returns `defer` with a reason, not a throw. Categorizing without an LLM is a normal choice, not a fallback.

**LLM plugin.** Uses the AI SDK language model passed on the call, or the default passed to `createMemory`. The prompt asks for a ticket in the shape above and names the durable sectors and the kind of each. It tells the model that the attached session is not reliable and that `sessions/` is not a sector it may file into. If no model was passed, `decide` throws `model_required`. The plugin does not pick a provider.

**Screening first.** `decisions.screen(text)` is a free first pass: synchronous, no model, no query, no write. It turns away a message that holds nothing to remember, either empty or made only of filler ("ok thanks!", "haha nice", "bye"), and keeps everything with a content word, in any language. It is conservative on purpose. A real memory dropped here would be lost silently, while small talk let through only costs one `decide`. On the 5,882 LoCoMo turns it skips 12, all filler, and none that a LoCoMo question depends on. A cheap pipeline runs `screen`, then laya, then an LLM only where laya cannot route.

**SystemOne plugin.** `systemOneDecisionPlugin()` asks a decision model two choice questions, action and sector, over Ollama's `/v1/systemone` endpoint. The default model is laya (`layaDecisionModel`, `laya:421m-typed-decisions-mlx-fp16`) on `http://127.0.0.1:11434`. A decision model has no decoder, so it routes and the caller supplies the text: the input becomes the fact, and the file id is a slug of its first words, unless `facts` or `fileId` say otherwise. Below `minConfidence` (default 0.25) on the sector it defers. It can answer `correct` but cannot name the file to replace, so a correction takes its target from `supersedes`; without one it defers, or stores when `correctionWithoutTarget` is `"store"`. A malformed answer is `invalid_ticket` and an unknown sector is `unknown_sector`. A server that is down or answers with an error status is a transport error naming the address, not a ticket error. By default laya chooses among every durable sector except `timeline/daily/` and `timeline/weekly/` (`routedSectors`). Offered those, it filed any statement with a time word as a timeline event ("I love pasta, get me some tonight" became a daily event), and removing them raised sector accuracy from 23 to 30 of 36 labelled statements. Timeline files come from dream rollups. A caller who wants dated events routed directly passes `sectors`. `pnpm test:laya` runs it against a local server.

A hosted decision service with the same request shape works too. `endpoint` is the full address to post to, and `apiKey` is sent as a bearer token. Sarvam's Decisions API serves Sarvam Prism:

```ts
systemOneDecisionPlugin({
  model: "sarvam-prism",
  endpoint: "https://api.sarvam.ai/v2/systemone",
  apiKey: process.env.SARVAM_API_KEY,
})
```

The key goes only to that endpoint. Nothing else in the library sends it anywhere.

A hosted service rate-limits bursts. A 429 or a 5xx is retried up to `retries` times (default 4), waiting what `Retry-After` says or doubling from `retryDelayMs` (default 500 ms). Any other error status is not retried: the request itself is wrong, and sending it again will not fix it.

Any object with `decide` is a plugin. The core does not special-case the two built-ins past "they implement the type". A third plugin can call a classifier or a different prompting scheme. It still cannot write, and it still receives and returns the same shapes.

`createMemory({ decision })` sets the default plugin. `decide` uses it. There is no default plugin that stores everything. If none was set and none was passed, `decide` throws `plugin_required`. Storing by default would make the judgment step decorative.

## What a drop means

`drop` means "do not store this." It does not delete an existing file. Deleting or rewriting an existing file is `correct`, or a dream operation. See [dreaming](dreaming.md).

An explicit "that is not happening anymore" about a fact we already stored is a `correct` or a dream `redact` / `drop` of that file, not a decision `drop` of the new sentence alone. The plugin can return `correct` and name `supersedes`. The application can also pass that sentence to a dream instead. Decision does not go looking through the tree unless the plugin itself calls `files.read`. The LLM plugin may be given the lexical hits for the text, as read-only context, so it can fill `supersedes`. Those reads go through [files](files.md) and [search](search.md). They are not writes.

## Audit row

`apply` inserts `mmo_decision`: the user, the action, the reason, the ticket, and the commit id if one was written. For `store` and `correct` the row is written in the commit's own transaction, so there is never a commit without its decision or a decision pointing at a commit that did not land. `decide` alone inserts nothing. A crash between `decide` and `apply` leaves no row, which is accurate: nothing was decided into the store.

The audit row is not a file and is not searched.

## How it connects

- [versioning](versioning.md) receives one `commit` from `apply` when the action writes.
- [files](files.md) is what a later read sees.
- [dreaming](dreaming.md) does not have to use the plugin. It does have to use `commit`. Dream operations are not stuffed through `decide`, because a dream has already judged. They share the write, not the judgment.
- [sessions](sessions.md) does not call `decide`. Promoting a line out of a recap is the application's choice to call `decide` with `source: "session"`.

## Invariants

- A test can run `decide` with a fake model and assert the tree is unchanged.
- `apply` of `drop` or `defer` leaves `mmo_head` unchanged.
- `apply` of an invalid ticket leaves `mmo_head` and `mmo_decision` unchanged.
- `apply` never calls the plugin.
