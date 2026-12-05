# Run log

Newest first. Server runs used Postgres 17 on the home server described in [methodology.md](methodology.md). ₹ is what Sarvam billed.

| Date | Run | What | Result |
| --- | --- | --- | --- |
| 2026-12-05 | `locomo300-dated-v2-{recall,search,tools}` | Eve agent on sarvam-105b, 300 fixed LoCoMo questions, three memory modes | running |
| 2026-12-05 | `locomo300-dated-recall` (invalid) | first Eve recall run | 52.7%; harness bug, not a memory result (F10) |
| 2026-12-05 | `pg-dated` | LoCoMo retrieval with the session date stored in each memory | combined:0.35 recall@5 0.648, @10 0.739 (F9) |
| 2026-12-05 | `one-user` (restart) | 99,053 LongMemEval memories in one user, after the embedding fix (#44) | running |
| 2026-12-05 | `one-user` | first attempt | ingest 99,053 at 70 to 100 ms a write; lexical search about 1.9 s a query; crashed embedding a 10,678-token file (F3) |
| 2026-12-05 | `pg-prism` | LoCoMo, Sarvam Prism decides each turn | 26% dropped; combined:0.35 recall@5 0.576 (raw 0.619); ingest 1,662 s (F6) |
| 2026-12-05 | `locomo-ret-c35-top20-temporal-low` | 320 temporal questions, reader reasoning low | 70.6% (off: 50.6%); ₹19.32 (F5) |
| 2026-12-05 | `locomo-full` | LoCoMo, whole conversation as context | 74.9% over 1,540; ₹15.63 (F4) |
| 2026-12-05 | `locomo-ret-c35-top20` | LoCoMo, top 20 of combined:0.35 | 70.4% over 1,535; about ₹22 (F4) |
| 2026-12-05 | `pg-raw` | LoCoMo retrieval, 7 channels, Postgres, Sarvam embeddings | best combined:0.35 recall@5 0.619, @10 0.715; ingest 719 s; ₹0.75 (F2) |
| 2026-12-04 | LongMemEval lexical | 470 questions, PGlite, after #34 | recall_all@5 0.736, @10 0.815 (F1) |
| 2026-12-04 | `server-v2` | LoCoMo retrieval after #34, local Ollama embeddings | combined recall@5 0.613, @10 0.709 (F1) |
| 2026-12-04 | `server` | LoCoMo retrieval before #34 | lexical recall@5 0.000; combined 0.504 (F1) |
| 2026-12-04 | write profile | 100-write batches on the server disk | 71 to 233 ms a write before #38, 37 to 48 ms after (F7) |
| 2026-12-04 | laya, conv-26 | local SystemOne gate on one conversation | kept 175 of 419; lexical recall@5 0.548 to 0.340 (F6) |
