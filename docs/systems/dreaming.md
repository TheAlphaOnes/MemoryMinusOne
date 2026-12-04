# Dreaming

Dreaming is the consolidation pass. It reads memory that is already stored and writes commits that move, shorten, redact, or correct it. The name comes from what sleep does to a day: most of it is discarded or compressed, and what remains is filed where it belongs.

It is separate from [decision](decision.md). Decision judges new text the application just handed us. Dreaming judges the tree we already have. It does not run because new text arrived. It runs because the application called it.

Instinct ran a pass like this about once a day. We copy the edits. We do not copy the schedule. There is no timer in the library, and no mode in which a dream starts itself.

## The call

```ts
await user.dream({
  mode: "light" | "standard" | "deep",
  model,
  refreshProfile: false,
})
```

`model` is an AI SDK language model. If neither the call nor `createMemory` passed one, the call throws `model_required` before it reads the tree.

`refreshProfile` defaults to false. When true, after the commits land, dreaming calls [profile](profile.md) `refresh` with the same model. The one-pager write is the profile module's write, not a commit. When false, the one-pager is left alone, even if the tree changed under it. The packet will still carry the old `generatedAt`, which is the signal that it is stale.

## What each mode may read, and what it may do

| Mode | Reads | May do |
| --- | --- | --- |
| `light` | Commits since the previous dream, the files those commits touched, and the current one-pager | `shorten`, `redact`, and a `move` when a fact is obviously in the wrong sector |
| `standard` | The current reliable tree (`HEAD`). `sessions/` is not included. | Everything in `light`, plus `generalize` and `correct` |
| `deep` | The reliable tree, and parent revisions of files it is about to change. Still not `sessions/`. | Everything in `standard`, plus `drop` of a file whose fact has expired, and a weekly rollup from daily timeline files |

A mode does not do the work of a heavier mode "a little". `light` does not generalize. A caller who wants generalization asks for `standard`. This is so the cost of the call is predictable.

`deep` is the same commit path with a wider read. It is not a second implementation.

The previous dream is the latest commit with actor `dream`. If there has never been one, `light` reads the commits since the first commit.

## The operations

The model returns operations. It does not return SQL, and it does not return markdown to save. We parse the model output into this union or reject the dream with `invalid_dream` and write nothing.

```ts
type DreamOp =
  | { op: "move"; fromId: string; fact: string; toId: string; toSector: string; reason: string }
  | { op: "shorten"; id: string; facts: string[]; reason: string }
  | { op: "generalize"; id: string; facts: string[]; reason: string }
  | { op: "redact"; id: string; facts: string[]; reason: string }
  | { op: "correct"; id: string; facts: string[]; reason: string }
  | { op: "drop"; id: string; reason: string }
  | { op: "rollup"; fromIds: string[]; toId: string; facts: string[]; reason: string }
```

Each operation that passes validation becomes one commit, actor `dream`, message from `reason`. The commit goes through [versioning](versioning.md). Dreaming does not update `mmo_file_revision` or `mmo_head` itself.

| Operation | Commit | Allowed in |
| --- | --- | --- |
| `move` | Two file revisions. `fromId` loses that fact. `toId` gains it. One commit, matching revision `c12e56c`. | `light` and up |
| `shorten` | One file. Fewer facts, same claims. Parent keeps the longer wording. No new trait. | `light` and up |
| `generalize` | One file. An example becomes a broader trait. Parent keeps the longer story. Matches `59b7f36`, which both compressed and generalized, so it is a `standard` operation. | `standard` and up |
| `redact` | One file. New facts must not contain the secret the parent had. Matches `61fb47e`. | `light` and up |
| `correct` | One file. New facts are the correction and include a date. Parent keeps the wrong claim. Matches `7e9e1c2`. | `standard` and up |
| `drop` | One commit that removes the head pointer. The revision remains. Used when a dated plan is over ("exams this weekend") or the user said it is not happening. | `deep` only |
| `rollup` | One new or replaced weekly timeline file, plus the daily files left as they are. Dailies are not deleted. The weekly file links to them. | `deep` only |

`toSector` on a move has to be a real sector, and the kind of `toId` has to match that sector. Moving a transfer detail from a person to a workstream means `toSector` is `workstreams/active/` (or `completed`) and `toId` is a workstream file. If `toId` does not exist, the commit creates it in that sector. Creating a file in the wrong sector fails the operation and skips it. One bad operation does not roll back the operations already committed. The dream returns which operations committed and which failed validation. The caller can look at `history.log`.

Two kinds of failure are kept apart. A reply that does not parse into the union (not JSON, not a list, an unknown op, a missing or mistyped field) refuses the whole dream with `invalid_dream`, and nothing is written: the model did not follow the contract, so none of its answer is trusted. An operation that parses but cannot be applied (an unknown file, an op the mode does not allow, a fact the source does not hold) is skipped and reported in `rejected` with its code. A failed model call is neither: the provider's error reaches the caller.

A move needs two different files, and an existing `toId` must already be in `toSector`: a move adds a fact, it does not relocate the file that receives it. A rollup may replace an earlier weekly file. It may not overwrite a file in another sector that happens to share the id.

`drop` of a file is not the decision action `drop`. Decision `drop` means "do not store this new text". Dream `drop` means "this stored file leaves `HEAD`". The names collide on purpose in English and differ in the type.

## What the model is not allowed to do

- Edit identity: name, timezone, email.
- Edit todos.
- Edit a session recap.
- Edit the one-pager directly. `refreshProfile` is the only way a dream changes it, and profile owns that write.
- Invent a sector.
- Write a fact into `HEAD` without a commit.
- See another user's tree.
- Read or edit `sessions/`. Those files are unreliable conversation state. A dream does not move, shorten, or generalize them.

The prompt includes the mode, the operations that mode allows, the sectors, and the files the mode is allowed to read. It does not include the system prompt of the application's agent.

## Forgetting

Nothing is forgotten because time passed. A file leaves `HEAD` only through dream `drop`, or through a `correct` / `redact` / `move` that removes a fact from it.

An explicit "this is not happening" is not auto-detected by the core. In `deep`, the model may return `drop` or `correct` when the text supports it. In `light` and `standard`, that sentence waits. The application can also send it through [decision](decision.md) as a `correct` ticket if it does not want to wait for a dream.

A one-time secret follows the redact row in the image: the current file loses the literal code, the parent commit still has it. `show` can still see it. We do not promise that history is scrubbed. Scrubbing history is a different feature and it is not this one. Callers who cannot live with a secret remaining in history should not put the secret in memory in the first place. Redaction is for codes that were stored and should leave the current tree.

## Tests the image requires

A fake model returns the operation. No network.

| Mode | Model asks for | Assert |
| --- | --- | --- |
| `light` | Move a transfer fact from a person to a workstream | Person `HEAD` lacks it. Workstream `HEAD` has it. `show` of the parent still has it on the person. One new commit, two files. |
| `standard` | Generalize a narrative | `HEAD` is the short trait. Parent `show` is the longer story. |
| `light` | Redact a one-time code | The code is absent from `HEAD` and present in the parent. |
| `standard` | Correct a travel-fee claim | `HEAD` is the dated correction. Parent `show` is the old claim. |
| `light` | A generalize | Rejected. No commit. |
| any, not called | — | No commit with actor `dream`. |

## How it connects

- Reads [files](files.md) and [versioning](versioning.md) `log`.
- Writes only through versioning `commit`.
- Optionally calls [profile](profile.md) `refresh` after those commits.
- Does not call the answering-agent [tools](tools.md). The agent never dreams.
- Does not call `decisions.decide`. The judgment inside a dream is the dream model, and the output is an operation, not a ticket. Sharing `decide` would force every consolidation through the new-text ticket shape and lose the one-commit move.

## Invariants

- A dream that is not called does not read and does not write.
- Every tree change a dream makes is a commit with actor `dream`.
- A rejected operation writes nothing for that operation.
- `light` never produces a `generalize`, `correct`, `drop`, or `rollup` commit. It may `shorten`, `redact`, and `move`.
