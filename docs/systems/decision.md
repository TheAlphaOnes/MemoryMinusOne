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

`source` tells the plugin where the text came from. It does not change validation.

`occurredAt` is when the thing happened, if the application knows. The plugin may put that date into a fact. We do not default it to "now" inside the fact text, because a backfilled conversation would be misdated.

## Ticket

```ts
type DecisionTicket = {
  action: "store" | "drop" | "correct" | "defer"
  sector?: string
  type?: Kind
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
| `store` | `sector`, `type`, `fileId` or `title`, at least one fact | One commit. Creates the file, or replaces it if `fileId` already exists. |
| `correct` | `supersedes` (an existing file id), at least one fact | One commit. Replaces that file. The previous revision stays in history. |
| `drop` | nothing else | No commit. The ticket row records the drop. |
| `defer` | nothing else | No commit. The application may ask again later. We do not keep a queue. |

`sector` is one of the ten paths in [files](files.md). Anything else is `unknown_sector`. `type` must be the kind that path allows. A mismatch is `invalid_ticket`, not a guess.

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

**Rule plugin.** The application passes ordered predicates. The first predicate that matches returns its ticket. No model. This is the path that files "I love pasta" into `knowledge/preferences` in tests without a network call. A rule plugin that falls off the end returns `defer` with a reason, not a throw.

**LLM plugin.** Uses the AI SDK language model passed on the call, or the default passed to `createMemory`. The prompt asks for a ticket in the shape above and names the ten sectors and the kind of each. If no model was passed, `decide` throws `model_required`. The plugin does not pick a provider.

Any object with `decide` is a plugin. The core does not special-case the two built-ins past "they implement the type". A third plugin can call a formula, a classifier, or a different prompting scheme. It still cannot write.

`createMemory({ decision })` sets the default plugin. `decide` uses it. There is no default plugin that stores everything. If none was set and none was passed, `decide` throws `plugin_required`. Storing by default would make the judgment step decorative.

## What a drop means

`drop` means "do not store this." It does not delete an existing file. Deleting or rewriting an existing file is `correct`, or a dream operation. See [dreaming](dreaming.md).

An explicit "that is not happening anymore" about a fact we already stored is a `correct` or a dream `redact` / `drop` of that file, not a decision `drop` of the new sentence alone. The plugin can return `correct` and name `supersedes`. The application can also pass that sentence to a dream instead. Decision does not go looking through the tree unless the plugin itself calls `files.read`. The LLM plugin may be given the lexical hits for the text, as read-only context, so it can fill `supersedes`. Those reads go through [files](files.md) and [search](search.md). They are not writes.

## Audit row

`apply` inserts `mmo_decision`: the user, the action, the reason, the ticket, and the commit id if one was written. `decide` alone inserts nothing. A crash between `decide` and `apply` leaves no row, which is accurate: nothing was decided into the store.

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
