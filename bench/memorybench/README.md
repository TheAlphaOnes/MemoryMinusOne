# MemoryBench

[MemoryBench](https://github.com/supermemoryai/memorybench) is Supermemory's open benchmark harness. It runs one pipeline (ingest, index, search, answer, judge) against any provider, with providers for Supermemory, Mem0, Zep, a RAG baseline, and a filesystem baseline, on LoCoMo, LongMemEval, and ConvoMem. Running Memory Minus One through it puts our numbers on the same software, prompts, and judge as theirs.

`provider.ts` here is our MemoryBench provider. `memorybench.patch` adds it to MemoryBench and lets MemoryBench use any OpenAI-compatible model API.

## What the patch changes

Against MemoryBench commit `063b86b`:

- `src/providers/memoryminusone/`: registers Memory Minus One. It loads `provider.ts` from this repository (`MMO_PROVIDER_MODULE`), so the library keeps its own dependencies (AI SDK 7) apart from MemoryBench's (AI SDK 5).
- `src/utils/openai-compat.ts`: with `OPENAI_BASE_URL` set, the OpenAI client points there and uses Chat Completions; `OPENAI_REASONING_EFFORT` is sent with each chat request; 429 and 5xx are retried. Without `OPENAI_BASE_URL`, behaviour is unchanged.
- `src/utils/models.ts`: adds `sarvam-105b` and `deepseekv4.1-flash-1017`.
- `EXTRACTION_MODEL` and `EMBEDDING_MODEL` environment overrides, so the RAG and filesystem baselines run on the same models.

No prompt, judge, metric, or dataset loader is changed.

## Running

```sh
git clone https://github.com/supermemoryai/memorybench && cd memorybench
git checkout 063b86b && git apply /path/to/MemoryMinusOne/bench/memorybench/memorybench.patch
bun install

export OPENAI_API_KEY=$SARVAM_API_KEY OPENAI_BASE_URL=https://api.sarvam.ai/v2 OPENAI_REASONING_EFFORT=none
export MMO_PROVIDER_MODULE=/path/to/MemoryMinusOne/bench/memorybench/provider.ts
export MMO_DATABASE_URL=postgres://... MMO_EMBED=sarvam MMO_DATED=1
export EMBEDDING_MODEL=embeddinggemma-2 EXTRACTION_MODEL=sarvam-105b

bun run src/index.ts run -p memoryminusone -b locomo -m sarvam-105b -j deepseekv4.1-flash-1017
bun run src/index.ts run -p rag -b locomo -m sarvam-105b -j deepseekv4.1-flash-1017
```

The Supermemory, Mem0, and Zep providers call those services' hosted APIs and need their API keys (`SUPERMEMORY_API_KEY`, `MEM0_API_KEY`, `ZEP_API_KEY`). PGlite does not run under Bun, so `MMO_DATABASE_URL` must point at Postgres.
