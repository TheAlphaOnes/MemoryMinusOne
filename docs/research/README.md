# Research

This folder is the record of how well Memory Minus One works, measured. It is written to be published: as blog posts, and as the evidence section of a paper on the library.

Every claim here has a number. Each number names the run that produced it, the data, the models, and the machine. If a claim cannot point to a run, it does not go in. What did not work is kept next to what did, because the negative results are half of what we learned.

| File | What it holds |
| --- | --- |
| [methodology.md](methodology.md) | Datasets, metrics, models, hardware, and how our protocol differs from published ones |
| [findings.md](findings.md) | Numbered findings, each with its evidence and what it means for the library |
| [comparison.md](comparison.md) | Our numbers next to Mem0, Zep, Supermemory, and full context, with the caveats |
| [log.md](log.md) | Every run, dated, with its config and result, newest first |
| [agenda.md](agenda.md) | What is still untested, part by part, and how each will be tested |

## Reproducing

Everything runs from `bench/` in this repository. The runs here were made on a 4-core, 15 GB home server with a spinning disk and no GPU, against Postgres 17, with models from Sarvam's Token Factory.

```sh
pnpm bench:locomo --channels lexical,embedding,combined:0.35     # LoCoMo retrieval
pnpm bench:longmemeval --channels lexical,combined                # LongMemEval retrieval
pnpm exec tsx bench/longmemeval/one-user.ts                       # every LongMemEval memory in one user
pnpm bench:qa --dataset locomo --context retrieval --from <run>   # answer and judge, Mem0's protocol
```

Set `MMO_DATABASE_URL` for Postgres (PGlite otherwise), `MMO_EMBED=sarvam` and `SARVAM_API_KEY` for Sarvam embeddings, and `MMO_READER`, `MMO_JUDGE`, `MMO_READER_REASONING` for the QA models.
