# Methodology

## Datasets

**LoCoMo** (Maharana et al., 2024). 10 long conversations between two people, 5,882 turns, 1,986 questions. Questions have five categories: multi-hop, temporal, open-domain, single-hop, and adversarial. Published memory results (Mem0, Zep) report categories 1 to 4 only, 1,540 questions. We report the same headline. Each question lists the dialogue turns that hold its evidence, which is what retrieval is scored against. Five questions name evidence ids that do not exist in the conversation; retrieval scoring drops them (1,535), answer scoring keeps them when the context is the whole conversation (1,540).

**LongMemEval_S** (Wu et al., 2024; cleaned release, September 2025). 500 questions. Each has its own haystack of about 50 sessions, about 115k tokens. The 30 abstention questions have no evidence and are left out of retrieval scoring (470). Retrieval is scored with the official metric code, ported to TypeScript and checked against it: recall_all@k, recall_any@k, and ndcg_any@k, over turns and over sessions.

**One user.** Not a published benchmark. Every unique session across all 500 LongMemEval haystacks, 19,143 sessions and 99,053 user turns, stored as one user's memory. The 470 questions are then asked against that one store. It answers the question the per-question haystacks cannot: what happens to recall and latency when one real person has two years of conversations in memory.

## What is stored

In the "raw" setting each user turn is one memory file, written through `decisions.apply` with a store ticket. Nothing is filtered or rewritten. In the "laya" and "prism" settings each turn first goes to a SystemOne decision model, which can drop it or route it to a sector.

## Retrieval metrics

recall@k: the share of questions where at least one evidence turn is in the top k (LoCoMo), or where all of them are (LongMemEval recall_all). MRR and nDCG are reported too. Retrieval needs no language model, so these numbers have no judge in them.

## Answer metrics

A reader model gets the question and some context and answers. A judge model compares the answer with the gold answer and says CORRECT or WRONG. Accuracy is the share judged correct.

- LoCoMo uses Mem0's judge prompt word for word (`ACCURACY_PROMPT` from the Mem0 evaluation code), which is the protocol behind the published 66.9% for Mem0.
- LongMemEval uses the official reader and judge prompts from the LongMemEval repository, with the per-type judge instructions.

Contexts:
- **retrieval**: the top k memories from one of our search channels. For LongMemEval each retrieved user turn is expanded to its round (user turn plus the assistant reply), as the paper does.
- **full**: the whole conversation or haystack, the "no memory system" baseline.
- **oracle**: only the evidence sessions, the ceiling.

## Models

| Role | Model | Price per 1M tokens (in / cached / out) |
| --- | --- | --- |
| Reader | sarvam-105b, reasoning off unless stated | ₹10 / 0.25 / 25 |
| Judge | deepseekv4.1-flash-1017, reasoning off | ₹14 / 0.25 / 55 |
| Embedding | embeddinggemma-2, 768 dimensions | ₹2 |
| SystemOne | sarvam-prism | ₹4 |

The reader is the cheapest chat model on the Token Factory. Temperature is 0.

## Hardware

A home server: 4 cores, 15 GB RAM, a spinning disk (an fsync is about 22 ms), no GPU, Debian, Node 22.13, Postgres 17 in Docker. Search runs in the library's process; there is no vector index.

## How this differs from published results

These differences matter when our number sits next to someone else's. They are repeated wherever a comparison is made.

1. **Reader.** Mem0's paper used gpt-4o-mini, Zep's and Supermemory's LongMemEval runs used gpt-4o. We use sarvam-105b with reasoning off. A weaker reader lowers our score.
2. **Judge.** Mem0 used gpt-4o-mini as the judge, we use DeepSeek. Judges differ by several points on the same answers. Only a run of their system through our harness removes this difference.
3. **Published numbers disagree with each other.** Zep reports about 75% on LoCoMo; Mem0's paper measured Zep at 66.0%. Vendor numbers from 2026 (Mem0 92 to 94%, Zep 90%) do not disclose their setup.
4. **One run each.** Most numbers here are one run. Temperature 0 makes the reader mostly repeatable, but not exactly.
