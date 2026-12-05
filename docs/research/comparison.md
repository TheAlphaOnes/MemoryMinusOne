# Comparison with other memory systems

Read [methodology.md](methodology.md#how-this-differs-from-published-results) first. Our reader is weaker than theirs, our judge is different, and published numbers disagree with each other. The table puts the numbers side by side; it does not make them equal. The only comparison that settles anything is their system run through our harness, which is on the [agenda](agenda.md).

## LoCoMo, categories 1 to 4, LLM judge

| System | Reader | Judge | Accuracy | Source |
| --- | --- | --- | --- | --- |
| Full context (Mem0's run) | gpt-4o-mini | gpt-4o-mini | 72.9% | Mem0 paper |
| Mem0ᵍ (graph) | gpt-4o-mini | gpt-4o-mini | 68.4% | Mem0 paper |
| Mem0 | gpt-4o-mini | gpt-4o-mini | 66.9% | Mem0 paper |
| Zep (Mem0's run) | gpt-4o-mini | gpt-4o-mini | 66.0% | Mem0 paper |
| LangMem | gpt-4o-mini | gpt-4o-mini | 58.1% | Mem0 paper |
| OpenAI memory | gpt-4o-mini | gpt-4o-mini | 52.9% | Mem0 paper |
| **Full context (our run)** | sarvam-105b | DeepSeek v4.1 flash | **74.9%** | run `locomo-full` |
| **Memory Minus One, top 20** | sarvam-105b | DeepSeek v4.1 flash | **70.4%** | run `locomo-ret-c35-top20` |
| Memory Minus One, top 20, reasoning on temporal (projected) | sarvam-105b | DeepSeek v4.1 flash | about 74.6% | F5 |

Relative to full context, which removes some of the reader and judge difference: Mem0 is 6.0 points under its full-context baseline, we are 4.5 points under ours.

Vendor numbers from 2026 (Mem0 about 92 to 94%, Zep about 90%) are reported with newer readers and undisclosed configurations. They are not in the table.

## LongMemEval_S

| System | Reader | Accuracy | Source |
| --- | --- | --- | --- |
| Supermemory | gpt-4o | 81.6% | Supermemory research page |
| Zep | gpt-4o | 71.2% | Zep paper |
| Full context (Zep's run) | gpt-4o | 60.2% | Zep paper |
| Memory Minus One | sarvam-105b | not yet run | |

## Instinct

Memory Minus One's filesystem, sectors, and alias search follow the design of Instinct's memory. Instinct has published no benchmark numbers, so the comparison is of design, not score. What the benchmarks say about the Instinct design is in [findings.md](findings.md): exact alias matching alone scored 0% on natural questions (F1), and the decision gate that decides what to keep loses evidence (F6).

## Sources

- Mem0: Chhikara et al., *Mem0: Building Production-Ready AI Agents with Scalable Long-Term Memory*, arXiv:2504.19413.
- Zep: Rasmussen et al., *Zep: A Temporal Knowledge Graph Architecture for Agent Memory*, arXiv:2501.13956.
- Supermemory: supermemory.ai/research.
- LongMemEval: Wu et al., *LongMemEval: Benchmarking Chat Assistants on Long-Term Interactive Memory*, arXiv:2410.10813, and github.com/xiaowu0162/LongMemEval.
- LoCoMo: Maharana et al., *Evaluating Very Long-Term Conversational Memory of LLM Agents*, arXiv:2402.17753.
- Mem0 on 2026 benchmark claims: mem0.ai/library/agent-memory/ai-memory-benchmarks-in-2026.
- Sarvam Token Factory pricing: sarvam.ai/token-factory.
