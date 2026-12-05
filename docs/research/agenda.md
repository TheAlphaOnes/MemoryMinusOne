# Agenda

Every part of the library, what has been measured, and how the rest will be. A part is done when it has a finding.

| Part | Measured | Next test |
| --- | --- | --- |
| Search: lexical, embedding, combined | F1, F2, F3 | LongMemEval channel matrix; the 35% vs 50% default on a second dataset |
| Scale | ingest and lexical latency (F3, log) | finish `one-user`: recall and p50/p95 latency for every channel at 99k memories in one user; then a vector index and a lexical prefilter if needed |
| Answering | LoCoMo (F4, F5) | LongMemEval QA: retrieval, full, oracle. Knowledge-update and abstention questions are the ones that test memory rather than search |
| Temporal | F5 | resolve relative dates to absolute ones at write time, then rerun temporal with reasoning off |
| Multi-hop | F4 | neighbouring turns around each hit; top 30 and top 50 |
| Decision: formula, LLM, laya, Prism | F6 (gate) | routing accuracy: does the chosen sector match a hand-labelled sample; Prism as a router that never drops |
| Write path: fact extraction | not yet | an LLM extracts facts per session, stored next to the raw turns; the LongMemEval paper reports recall@10 rising from 0.78 to 0.86 this way |
| Versioning and history | write latency (F7) | LongMemEval knowledge-update questions: does reading history (`correct` supersedes) answer "what is my current X" better than search over raw turns |
| Dreaming | not yet | dream over a LoCoMo user, then rerun retrieval and QA: does consolidation raise or lower recall, and what does it cost |
| Sessions: compact and recap | not yet | compact each LongMemEval session; answer from recaps only, and from recaps plus search |
| Context packet and one-pager | not yet | answer with the packet prepended vs not |
| Agent tools, in a real harness | not yet | an Eve agent with a real model and the memory tools answers LoCoMo questions on its own: how often it searches, reads, and gets the answer (`bench/eve`) |
| Head-to-head | not yet | Mem0's open-source library through our exact harness: same data, reader, and judge |
| Isolation | unit tests | two users with the same file ids under load |
