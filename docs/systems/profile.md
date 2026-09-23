# Profile

Profile is two documents that the Instinct context image already separates. They stay separate here.

**Identity** is name, timezone, and account email. The application writes it. A model does not.

**The one-pager** is a cache generated from the file tree. It is what the model is always handed about the user's life, how hard the agent should push, and how it should speak. It is not a file in the tree. It is not history.

## Identity

Stored on `mmo_user`. The fields and the rules are in [users](users.md). This module is the update path so the application has one place to set "who this user is" after create:

```ts
await user.profile.setIdentity({ name, timezone, email })
```

`setIdentity` writes the user row through the users module. It does not write `mmo_profile`. Passing an empty name clears the name. We do not keep the old name because a field was omitted. The application sends the whole identity it wants stored.

Dreaming does not call `setIdentity`.

## The one-pager

Three sections, and no fourth that we invent because it seems useful.

| Section | What it is | Instinct's name |
| --- | --- | --- |
| `life` | Circumstances, relevant people, relevant work | Life context |
| `autonomy` | When the agent should act and when it should ask | Autonomy calibration |
| `voice` | How to talk on this channel | Channel communication style |

Plus `generatedAt`. Instinct's snapshot had no generation timestamp. Dates inside the prose were the only hint it was stale. We always set `generatedAt` to the time `refresh` finished. The context packet includes it so the application can put "this page was generated at …" in front of the model.

The body of each section is prose the model wrote, bounded by the prompt. We do not target 4,250 tokens. That number is one observed snapshot, not a quota. The prompt tells the model to keep each section short enough to inject on every turn. If a caller needs a hard cap, it truncates the packet. The library stores what the model returned after a successful parse.

```ts
await user.profile.get()
await user.profile.refresh({ model })
```

`get` returns identity and the one-pager. If no refresh has run, the three sections are empty and `generatedAt` is absent. `get` does not call a model and does not invent a paragraph.

`refresh` reads the reliable `HEAD` through [files](files.md). It skips `sessions/`. A chat summary is not a source for the one-pager. It then calls the language model and replaces `mmo_profile`. It does not write a commit. Replacing a cache is not a memory edit. The previous prose is gone. The files it was derived from are still in the tree and in history.

No model, `model_required`, cache unchanged.

A failed parse throws `invalid_profile` and leaves the previous cache in place.

`refresh` is not called from `context.assemble`. Opening a turn does not regenerate the page. Regeneration is `refresh`, or a dream called with `refreshProfile: true`. See [dreaming](dreaming.md). That flag runs `refresh` after the dream's commits, so the page sees the consolidated tree.

## What the one-pager is not

- It is not a place to store a fact that exists nowhere else. If the page says the user likes pasta, the dining file should already say it. A refresh that is the only copy of a fact is a bug in the prompt, and the fact should have gone through [decision](decision.md).
- It is not searched. Lexical and embedding search read files. A hit on the one-pager would double-count the files it was built from.
- It is not edited by the answering agent.

## How it connects

- [users](users.md) owns the identity columns. `setIdentity` is a delegate.
- [files](files.md) is the source `refresh` reads.
- [dreaming](dreaming.md) may call `refresh` at the end. It does not write `mmo_profile` itself.
- [context](context.md) reads `get` and places identity and the one-pager as the first two blocks, including `generatedAt`.

## Invariants

- `context.assemble` does not change `generatedAt`.
- `setIdentity` does not change the one-pager.
- `refresh` does not change name, timezone, or email.
- Two users do not share a one-pager row.
