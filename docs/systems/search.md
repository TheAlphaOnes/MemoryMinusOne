# Search

Search answers "which current files match this query" for one user. It has two channels and one combiner. They are three functions. A caller who wants keyword search calls keyword search. A caller who wants embeddings calls embeddings. A caller who wants both asks for the combination.

It does not write files, commits, or tickets. It reads `HEAD` only. Older revisions are reached with [versioning](versioning.md) `show`, not by searching them. Instinct's agent looked up old versions on purpose, with git. Ours does the same with `show`.

There is no vector index in the first version. The Instinct probes were keyword probes. Embeddings are the extra channel we add for the probe keyword search failed.

## Lexical

```ts
await user.search.lexical(query, { limit })
```

Case-insensitive match over the current files of this user. No model. No embedding table. `limit` defaults to 20. The probe image used 5 and 50. Both have to be expressible. `limit` is a cap on what we return, not a change in the ranking.

### What is matched

| Field | Tier | Why it is this tier |
| --- | --- | --- |
| File id, exact | 0, best | The id is the file's name. `dining` is the dining file. |
| One alias, exact | 1 | This is the `takeout` → dining hit, and the `my gf` → person hit. |
| Path segment, exact | 2 | `preferences` can surface files in that sector. Weaker than an alias, because the sector is broad. |
| Words shared with the fact text | 3, ranked by BM25 | `pasta` inside the dining facts. `What degree did I graduate with?` reaching the file that says `degree`. |
| Nothing | miss | Not returned. |

A file scores by its best tier. Exact means the whole query equals the id or the whole alias, after lowercasing both sides. A multi-word query (`romantic partner`, `Italian noodles I enjoy`) is exact against an alias only when the whole string is that alias.

Tier 3 is word matching. The query and each file's facts are lowercased and split into words and numbers. Punctuation goes, and so do common words (`what`, `did`, `I`, `the`), which say nothing about which file is meant. A file that shares at least one remaining word with the query is a hit, ranked by BM25 over this user's files: a rare word counts for more than a common one, a repeated word for more than a single use, and a long file does not win only by being long. Words are not stemmed. `noodle` does not match `noodles`.

Tier 3 used to require every word of the query to appear in the file. That suited a one-word probe and failed a question: `What degree did I graduate with?` matched nothing, because no file contains `what` and `with?` alongside `degree`. On LongMemEval_S the change took lexical search from almost never finding the evidence to finding all of it in the top ten sessions for 81.5% of questions (see [benchmarks](../benchmarks.md)).

`score` is in 0..1 so it can be combined with an embedding score: tiers 0, 1, and 2 score 1, 0.75, and 0.5, and a word match scores up to 0.25, scaled against the best word match for that query.

Inside one tier, reliable files beat unreliable ones, then a higher score beats a lower one, then more matched aliases beat fewer, then the file whose `HEAD` commit is newer beats the older one. Recency is a tiebreak, not a tier. Instinct was good at recency when the words hit. It was not good at paraphrase. We do not promote a file only because it is new.

### The probe image, as tests

| Query | Lexical result |
| --- | --- |
| `pasta` | Dining first, because the fact text contains the token. |
| `takeout` | Dining first, because `takeout` is an alias, even if no fact says it. |
| `Italian noodles I enjoy` | No hit, unless some alias or fact shares one of `italian`, `noodles`, `enjoy`. The reported dining file does not. The test asserts the absence. |
| `pazta` | No hit. We do not run edit distance. The test asserts the absence. |
| A person's name, `my gf`, `romantic partner` | That person first, when those strings are aliases on the file. |
| That name plus an extra character | No special case. It hits only if a token or an alias still matches exactly. We do not claim the image's last row. |

Two files may share an alias. Both return. The tier rules order them. We do not uniquify by sector.

Lexical search does not consult `mmo_embedding`, the one-pager, or todos. It does search `sessions/` files, the compaction recaps, with `reliable: false` (see below); pass `includeUnreliable: false` to leave them out.

## Embedding

```ts
await user.search.embedding(query, { model, limit })
```

Optional. `model` is an AI SDK embedding model. If the call and `createMemory` both omitted one, this throws `embedding_required`. It does not fall back to lexical.

### What is stored

One vector per current file, in `mmo_embedding`: user, file id, model id, and the vector as an array of numbers. No pgvector. No ANN index. Similarity is computed over this user's rows, read 2,000 at a time and dropped once scored, so memory stays at one page however large the user's memory grows. Freshness is checked from file ids and revision keys alone, without loading vectors. Loading every vector at once ran a user with 99,053 memories out of a 4 GB Node heap. Time still grows with the number of memories, since every vector is scored on every query. An index later has to keep this function's signature.

The text we embed is the markdown view from [files](files.md): id, kind, aliases, facts. Aliases are in the text so a vector has a chance on `takeout` too. That does not make the embedding channel responsible for the alias hit. Lexical already has it.

Embedding models reject input past their window, which is often 512 to 8192 tokens. The text is cut to `embeddingMaxChars` characters (default 5000, set with `createMemory({ search: { embeddingMaxChars } })`), so a long file is embedded by its head and the query is cut the same way. Lexical search still reads the whole file. One user with a pasted document of 10,000+ tokens made every embedding search fail before this cap existed. The default was 8000 until a provider estimated 8000 characters of dense text at 10,587 tokens and refused it; 5000 leaves room.

Commits do not embed. Vectors are written on read: each `search.embedding` (and `search.combined`) call compares every current file's stored vector key with the file's current revision, embeds the files that are missing or stale in chunks of 256, storing each chunk as it finishes, then embeds the query and ranks. When a large backlog fails part way, the chunks already stored are kept, and the next search embeds only what is left. The first search after a change is slower by that batch. It does not change the tree. Keeping embedding off the write path means a commit never fails, or waits, because an embedding provider is slow or down.

When `HEAD` moves, the next search replaces the old vector. Old revisions have no vectors. `show` does not search.

Ranking is cosine similarity, highest first. A score of zero or below is a miss and is not returned. We do not return "closest" files when none of them are actually close. A floor avoids a nonsense ranking on an unrelated query. The floor is `0`. Negative cosine is a miss.

The model id is stored with the vector. A query embedded with a different model id does not compare against those rows. It re-embeds the files with the model it was given. Comparing two models' spaces is a silent bug.

### The miss lexical cannot fix

`Italian noodles I enjoy` is the test of this channel. A fake embedding model in the test places that query next to the dining file and far from a person file. `search.embedding` ranks dining first. `search.lexical` on the same files still returns nothing. Both assertions stay.

## Combined

```ts
await user.search.combined(query, {
  model,
  limit,
  weights: { lexical: 0.5, embedding: 0.5 },
})
```

Runs both channels. If no embedding model was passed, throws `embedding_required`. It does not quietly return the lexical list. A caller who can tolerate a lexical-only result calls `search.lexical`.

A file's combined score is `weights.lexical * lexicalScore + weights.embedding * embeddingScore`.

Lexical score is `1` at tier 0, `0.75` at tier 1, `0.5` at tier 2, up to `0.25` for a word match (the best word match for the query gets `0.25`, the others their BM25 share of it), and `0` on a miss. Embedding score is the cosine, or `0` if that channel missed the file. Weights default to equal. They must be non-negative and not both zero, or the call is `invalid_weights`.

A file missed by both is absent. A file hit by one is present, scored with a zero from the other. That is how `pasta` still wins when embeddings are lukewarm, and how `Italian noodles` can surface when lexical is zero, as long as the embedding score carries it.

## What a hit contains

Lexical, embedding, and combined all return this. The section is not optional. It is how a caller knows which part of the filesystem the memory came from.

```ts
type SearchHit = {
  fileId: string
  section: string
  kind: string
  reliable: boolean
  score: number
  lexical?: number
  embedding?: number
}
```

`section` is the filesystem path the file lives under, such as `knowledge/preferences/` or `sessions/`. The caller can group or filter by it. A hit without a section is a bug. `reliable` is false only for kind `session`.

A reliable hit outranks an unreliable hit at the same tier. A session file can match, and it stays in the `sessions/` section, flagged. It does not sit above a durable alias hit just because the chat mentioned the same word.

`includeUnreliable` defaults to true, so the session section is part of search. Passing false drops `reliable: false` hits. The flag on the remaining hits is still returned.

The combined result also includes the two raw scores, so the caller can see which channel fired. Tools that only need lexical do not call `combined`. Lexical hits still carry `section`, `kind`, and `reliable`.

## What search refuses

- A query that is empty or only whitespace. `invalid_query`, no scan.
- Another user's files in the candidate set.
- Writing a commit from either channel.
- Treating a todo or the one-pager as a hit. Those are not files in the tree. A session file is a hit, in its own section, and it is marked unreliable.

## How it connects

- [files](files.md) supplies `HEAD` and the markdown view.
- [versioning](versioning.md) moving `HEAD` is what makes an embedding stale.
- [tools](tools.md) `grep` calls `search.lexical` only. The agent is not handed `combined` or `embedding` unless the application passes those tools itself. Keyword search is the Instinct behavior. The application opts into the other two by calling them, or by mounting its own tools.
- [decision](decision.md)'s LLM plugin may call `lexical` as read-only context when choosing `supersedes`. That call does not write.

## Invariants

- `search.lexical` does not read `mmo_embedding` and does not require a model.
- `search.embedding` and `search.combined` throw `embedding_required` rather than degrading.
- A lexical test for `pazta` and for `Italian noodles I enjoy` asserts an empty result on the reported dining file.
- Search results never include a file id that `files.read` would reject.
- Every hit includes `section` and `reliable`. A `session` hit has `section` `sessions/` and `reliable: false`.
