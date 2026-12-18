# Instinct, as evidence

Memory Minus One is not Instinct and not Supermemory. The shape of the files, the turn packet, the keyword search, and the consolidation edits comes from a public reconstruction of Instinct. This file is that evidence. The other system files say what we build from it.

The notes live in `.context/instinct-memory-system/`, a folder kept on the local machine and not in this repository. They are a saved post, [Dhravya Shah, 21 Sep 2026](https://x.com/DhravyaShah), plus six images. The post says the reconstruction was made by probing the product, not by reading its code, and that some of it may be wrong. Where the post and an image disagree, we follow the image.

## The six images

| Image | What it is | What we take |
| --- | --- | --- |
| `HSrVXAqacAEIWb9_MB0l.jpg` | The tree the agent could list | The ten default sectors. See [files](files.md). |
| `HSrTZ7dawAAwNll_MB0l.jpg` | What is injected at the start of a turn | The five blocks. See [context](context.md). |
| `HSrb6j4a8AAcdyM_MB0l.jpg` | Search probes | What keyword search hits and what it misses. See [search](search.md). |
| `HSrZZdVb0AAU2W6_MB0l.jpg` | Four reported revisions | What a consolidation commit does. See [dreaming](dreaming.md). |
| `HSrivSDa4AAFE4V_MB0l.jpg` | Title card | Nothing structural. |
| `HSrglDwasAEa7tc_MB0l.jpg` | A Supermemory client that imitates Instinct | Not our design. See below. |

## The tree the agent could list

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

The post says Instinct's README also mentioned `timeline/raw`, `timeline/hourly`, and `timeline/monthly`, and that those directories were not in the copy the agent could see. We do not add them. Daily and weekly are the timeline.

## The five blocks handed to the answering model

Sizes are that one snapshot, not a budget we copy.

| Block | Reported contents | Reported size | Timestamp in that snapshot |
| --- | --- | --- | --- |
| Identity profile | Name, timezone, account email | Tiny | None |
| Memory one-pager | Life context, autonomy calibration, channel communication style | About 4,250 tokens. Derived from the files. Refreshed on the order of a day. | No generation timestamp |
| Active todos | Ids, owner markers, titles. Bodies were not inlined. | About 25 pending and 7 in progress | None |
| Compaction recap | Conversation anchors, open loops, exact identifiers, completed work | About 8,750 tokens. That recap covered 19 Sep and was labeled as written at compaction. | Written at compaction |
| Session identifier | The current chat session | One id | — |

The live conversation is not one of these blocks. The caller already has it. Anything not in the packet, the model reads with tools.

Instinct's one-pager had no generation time. A stale page could only be noticed from dates buried in the prose. We store `generatedAt` and return it. See [profile](profile.md).

## What search did

Keyword search over names, aliases, and file text. No vector index.

| Query | Result | What that means for us |
| --- | --- | --- |
| `pasta` | Dining ranked first | A word in the facts hits. |
| `takeout` | Dining ranked first | An alias hits even when the fact does not say that word. The reported dining file aliases include `takeout`. |
| `Italian noodles I enjoy` | No hits at limit 5 or 50 | A paraphrase is a miss. This is why embeddings exist as a second channel, not as a replacement. |
| `pazta` | No hits | A one-character typo on an ordinary word is a miss. We do not add edit-distance search to cover it. |
| A known name, `my gf`, `romantic partner` | The same person ranked first | Aliases on a person file are the feature, not a fuzzy matcher. |
| That name with an extra character | The same person ranked first | Uneven and unexplained. We do not promise this row. If it matches later, it matches because a token still matched. |

## What a consolidation revision did

Each row is one reported commit. None of them is "append a line".

| Revision | What changed | Operation we implement |
| --- | --- | --- |
| `c12e56c` | Moved a pending transfer detail off a person record and onto a workstream | `move` |
| `59b7f36` | Shortened a narrative and turned a single example into a broader trait | `rewrite` |
| `61fb47e` | Replaced literal one-time codes with generic wording | `rewrite` |
| `7e9e1c2` | Replaced a travel-fee claim with a correction | `rewrite` |

Old wording stays reachable in history. The current tree shows the edited file. See [versioning](versioning.md) and [dreaming](dreaming.md).

## Rules from the post that match the images

- A file has a path and a stable id. Path and id are different.
- The kinds seen on records were `preference`, `person`, `organization`, and `conversation`. The tree has more sectors than those four kinds. Kind and path are different fields. We also allow `fact`, `decision`, `timeline`, and `workstream`, one kind per sector that the image already has.
- A file is a list of facts, not an essay.
- Related files connect with `[[id]]` links. The tree is also a graph.
- Aliases exist so keyword search has something exact to hit.
- The answering agent does not write the memory files. A separate pass does.
- An explicit "this is not happening" can be dropped on that pass. A dated plan ("exams this weekend") stays until a pass decides it is over. Nothing decays because a clock fired.
- Instinct ran the pass about once a day, and would stop compacting past a token ceiling. We copy the pass. We do not copy the clock or the ceiling. The application decides when to call.

A file, as reported:

```markdown
---
id: dining
type: preference
aliases: [food, lunch, restaurants, takeout, delivery, dining]
---
- **Pasta:** Loves pasta; stated on 2026-09-15.
- Related: [[some-record-id]]
```

Our columns store that structure. Markdown is the view [tools](tools.md) return, not the storage format.

## What the last image is, and why we leave it

`HSrglDwasAEa7tc_MB0l.jpg` is a Supermemory example: a wrapper around a model, profile buckets, `memories.add` keyed by the calendar day, and their search, including an option to look at forgotten memories.

We do not call that API and we do not take that data model.

- History is our commits, not documents rebuilt on read from someone else's graph.
- A file is a file at `HEAD`, not a bucket.
- Forgotten text is an older revision, read with `show`, not a flag on their search.
- Dreaming runs when the application calls it, at a mode the application picked.

## What we add that the images do not have

These are ours. They are specified in their own files, not inferred from the post.

- The library owns the user, and every operation is scoped to one. See [users](users.md).
- Tables live in the caller's database through Drizzle, under the prefix `mmo_`. See [schema](schema.md).
- A decision plugin returns a ticket before anything is written. See [decision](decision.md).
- Dreaming has effort modes and no internal schedule. See [dreaming](dreaming.md).
- Session recaps are not memory files. See [sessions](sessions.md).
- Embeddings are a second search channel through an AI SDK embedding model. See [search](search.md).
- The one-pager carries `generatedAt`. See [profile](profile.md).
