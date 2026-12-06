# Findings

Each finding states what we measured, the evidence, and what it changed or should change in the library. **Worked** means it helped and is in the library. **Did not work** means we tried it and the numbers said no. **Open** means measured but not yet acted on.

Runs are named as in [log.md](log.md). LoCoMo numbers are the headline (categories 1 to 4) unless stated.

---

## Search

### F1. Whole-query keyword matching fails on natural questions. BM25 over words fixes it. (Worked, #34)

The first lexical channel matched the whole query against aliases and facts. A question is never a substring of a memory, so on LoCoMo it found the evidence for **0.0%** of questions at recall@5.

Adding a fourth tier, BM25 over tokenized words (k1 1.2, b 0.75, stopwords dropped), below the exact tiers:

| LoCoMo, local embeddings | before | after |
| --- | --- | --- |
| lexical recall@5 | 0.000 | 0.547 |
| combined recall@5 | 0.504 | 0.613 |
| combined recall@10 | 0.611 | 0.709 |
| combined MRR | 0.371 | 0.467 |

On LongMemEval_S, lexical recall_all@5 is 0.736 and @10 is 0.815, against 0.579 and 0.683 for the BM25 baseline in the LongMemEval paper. Part of that gap is tokenization (we split on non-letters and drop stopwords; the paper's baseline splits on whitespace).

*Lesson for the paper: the Instinct-style exact alias match is right for "pasta" and wrong for "What did Caroline say about the adoption agency?". A memory library needs both.*

### F2. Embeddings alone are worse than keywords. Combined is best, at 35% keyword weight. (Open)

LoCoMo, Postgres, Sarvam embeddinggemma-2 (run `pg-raw`):

| channel | recall@1 | recall@5 | recall@10 | recall@30 | MRR |
| --- | --- | --- | --- | --- | --- |
| lexical | 0.311 | 0.547 | 0.627 | 0.734 | 0.420 |
| embedding | 0.219 | 0.445 | 0.549 | 0.702 | 0.324 |
| combined, 20% lexical | 0.313 | 0.589 | 0.691 | 0.815 | 0.438 |
| **combined, 35% lexical** | **0.336** | **0.619** | **0.715** | **0.833** | **0.463** |
| combined, 50% (default) | 0.335 | 0.614 | 0.703 | 0.823 | 0.459 |
| combined, 65% lexical | 0.329 | 0.593 | 0.680 | 0.804 | 0.448 |
| combined, 80% lexical | 0.324 | 0.572 | 0.666 | 0.783 | 0.438 |

Combining adds about 7 points of recall@5 over the better single channel. The curve is flat between 35% and 50%, so the default of 50/50 costs half a point. Not worth changing the default on one dataset; worth checking on LongMemEval before deciding.

### F3. Long files broke embedding search entirely. (Worked, #44)

At one-user scale, one memory was 10,678 tokens. The embedding model's window is 8,192. Every embedding and combined search for that user threw, and because the whole backlog of 99k vectors was embedded as one batch and stored at the end, the failure discarded all of it. The library now cuts embedded text to `embeddingMaxChars` (default 8000) and embeds and stores in chunks of 256.

*Lesson: small-benchmark haystacks never contain the pasted document a real user eventually sends.*

---

## Answering

### F4. With the cheapest reader, our memory scores 70.4% on LoCoMo, above Mem0's published 66.9%, and below full context at 74.9%. (Open)

Reader sarvam-105b (reasoning off), judge DeepSeek, Mem0's judge prompt. Retrieval context is the top 20 from combined at 35% lexical.

| category | n | our memory | full conversation |
| --- | --- | --- | --- |
| single-hop | 841 | 83.5% | 90.8% |
| multi-hop | 282 | 62.4% | **81.9%** |
| temporal | 320 | **50.6%** | 35.8% |
| open-domain | 92 | 44.6% | 44.8% |
| **overall** | 1535 / 1540 | **70.4%** | **74.9%** |

Two honest readings:
- Against Mem0's paper (66.9%, full context 72.9% with gpt-4o-mini) we are in the same place relative to full context: a few points under it. We are not ahead of full context, as Zep and Supermemory report for LongMemEval.
- The cost is very different. Full context sent about 23,000 input tokens per question; retrieval sent about 1,100. Same answers within 4.5 points, at about one twentieth of the reader tokens.

Multi-hop is where we lose: 19.5 points under full context. A multi-hop answer needs two or three turns that do not share words with each other, and top 20 does not always hold all of them.

### F5. Temporal questions fail on date arithmetic, not retrieval. Reader reasoning fixes it: 50.6% to 70.6%. (Worked in the harness; library implication open)

Of the first 56 wrong temporal answers, the evidence was in the top 20 for 46. The reader had the right turn and got the date wrong: "last Saturday" said on 25 May became 21 May instead of 20 May; "the week before 27 June" became 27 June.

Same retrieval, same 320 questions, reader reasoning on (low):

| temporal, n = 320 | accuracy | reader cost |
| --- | --- | --- |
| reasoning off | 50.6% | about ₹0.014 a question |
| reasoning low | **70.6%** | ₹0.057 a question |

Full context scores only 35.8% on temporal: a 23,000-token conversation buries the session date. Retrieval puts the date next to the fact. Applied to the whole run, reasoning on temporal questions alone would move the overall score from 70.4% to about 74.6%, level with full context.

*Library implication: the memory library cannot make the reader reason, but it can do the arithmetic for it. Resolving relative dates ("last Saturday") to absolute dates at write time is the next experiment.*

---

## Writing

### F6. SystemOne as a gatekeeper loses evidence. (Did not work)

When a decision model can drop a turn, it drops turns that look like chit-chat and hold answers ("yeah, we went camping last weekend!").

| LoCoMo | turns kept | combined recall@5 | recall@10 | recall@30 | ingest time |
| --- | --- | --- | --- | --- | --- |
| store everything | 100% | **0.619** | **0.715** | **0.833** | 718 s |
| Sarvam Prism decides | 74% (1,422 of 5,463 dropped in 9 conversations) | 0.576 | 0.659 | 0.763 | 1,662 s |
| local laya decides (one conversation) | 42% (175 of 419) | lexical 0.340 vs 0.548 | lexical 0.376 vs 0.645 | | about 300 ms a turn |

Prism is much less aggressive than laya, and still costs 4 to 7 points of recall, and more than doubles ingest time. Cost is small, about ₹4 for all of LoCoMo.

*Lesson: a decision model should route and label, not delete at ingest. If it is used to filter, the raw turn should be kept somewhere searchable.*

### F7. A write was one disk sync per row; making it one transaction cut write latency 2 to 5 times. (Worked, #38, #40)

On the spinning disk, a write took 71 to 233 ms and grew with history, because finding the head commit scanned every commit, and the decision row was its own transaction. A head pointer on the user row and one transaction per write brought it to 37 to 48 ms, flat as history grows. Storing new embeddings in one multi-row statement per 500 replaced one commit per vector.

### F8. Hosted decision services rate-limit, and the plugin died on the first 429. (Worked, #42)

Ingesting LoCoMo through Prism stopped at the first HTTP 429. The SystemOne plugin now retries 429 and 5xx, following Retry-After. The QA harness hit the same wall: two 1,500-question runs died at question 300.

---

## Storage format

### F9. Storing the session date inside each memory raises retrieval by 3 points. (Open)

The raw runs stored `Caroline: …`; the session date lived only in the harness, which printed it next to each retrieved turn. A real agent sees only what is stored. Storing `[1:56 pm on 8 May, 2023] Caroline: …` instead (run `pg-dated`, all 1,981 questions):

| channel | recall@5 raw | recall@5 dated | recall@10 raw | recall@10 dated | MRR raw | MRR dated |
| --- | --- | --- | --- | --- | --- | --- |
| lexical | 0.547 | 0.576 | 0.627 | 0.653 | 0.420 | 0.453 |
| embedding | 0.445 | 0.452 | 0.549 | 0.568 | 0.324 | 0.326 |
| combined, 35% lexical | 0.619 | **0.648** | 0.715 | **0.739** | 0.463 | **0.490** |

Most of the gain is lexical: questions often name a month or year ("in May 2023"), and the date in the memory now matches it. Temporal questions gain most (combined recall@5 0.681 to 0.716).

*Library implication: a memory should carry when it was said. Today that is the application's job, done by putting the date in the fact text. A `said at` field that search and the agent tools both see would make it the library's.*

---

## Method

### F10. An integration bug looked exactly like a memory failure. (Lesson)

The first Eve run in recall mode scored 52.7% against 70.4% for the same memories through the QA harness, and 114 of 142 wrong answers were "I do not know". The memories were never the problem. The recall query was the serialized turn object, JSON keys and all, so unrelated memories were recalled; and the agent instructions said to "look in memory" first, which a model with no tools read as never having looked. Both were fixed, and the run repeated (`locomo300-dated-v2-*`).

*Lesson for anyone benchmarking memory inside an agent framework: before reading a score, print one full prompt. A memory system is judged on what reaches the model.*
