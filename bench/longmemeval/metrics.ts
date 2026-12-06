/**
 * LongMemEval's retrieval metrics, ported line for line from
 * src/retrieval/eval_utils.py so the numbers mean what the paper's mean.
 * Two quirks are kept on purpose: the DCG gives ranks 1 and 2 the same
 * weight, and a question with no answer-bearing user turn scores
 * recall_all = 1 and ndcg = 0 (Python's all([]) is True).
 */

function dcg(relevances: number[], k: number): number {
  const top = relevances.slice(0, k);
  if (top.length === 0) return 0;
  let total = top[0] as number;
  for (let index = 1; index < top.length; index += 1) total += (top[index] as number) / Math.log2(index + 1);
  return total;
}

/** rankings are indices into corpusIds, best first. */
export function ndcg(rankings: number[], correct: Set<string>, corpusIds: string[], k: number): number {
  const relevances = corpusIds.map((id) => (correct.has(id) ? 1 : 0));
  const sorted = rankings.slice(0, k).map((index) => relevances[index] as number);
  const ideal = [...relevances].sort((left, right) => right - left);
  const idealDcg = dcg(ideal, k);
  return idealDcg === 0 ? 0 : dcg(sorted, k) / idealDcg;
}

export type RetrievalScore = { recallAny: number; recallAll: number; ndcgAny: number };

export function evaluateRetrieval(rankings: number[], correct: string[], corpusIds: string[], k: number): RetrievalScore {
  const recalled = new Set(rankings.slice(0, k).map((index) => corpusIds[index]));
  return {
    recallAny: correct.some((id) => recalled.has(id)) ? 1 : 0,
    recallAll: correct.every((id) => recalled.has(id)) ? 1 : 0,
    ndcgAny: ndcg(rankings, new Set(correct), corpusIds, k),
  };
}

const stripTurn = (id: string) => id.split("_").slice(0, -1).join("_");

/** Turn rankings scored at session level: k grows until k distinct sessions are covered. */
export function evaluateTurnToSession(rankings: number[], correct: string[], corpusIds: string[], k: number): RetrievalScore {
  const sessions = corpusIds.map(stripTurn);
  const correctSessions = [...new Set(correct.map(stripTurn))];
  let effective = k;
  const distinct = (limit: number) => new Set(rankings.slice(0, limit).map((index) => sessions[index])).size;
  while (effective <= sessions.length && distinct(effective) < k) effective += 1;
  return evaluateRetrieval(rankings, correctSessions, sessions, effective);
}

export const KS = [1, 3, 5, 10, 30, 50] as const;

export type QuestionMetrics = {
  turn: Record<string, number>;
  session: Record<string, number>;
};

export function scoreRanking(rankings: number[], correct: string[], corpusIds: string[]): QuestionMetrics {
  const turn: Record<string, number> = {};
  const session: Record<string, number> = {};
  for (const k of KS) {
    const t = evaluateRetrieval(rankings, correct, corpusIds, k);
    turn[`recall_any@${k}`] = t.recallAny;
    turn[`recall_all@${k}`] = t.recallAll;
    turn[`ndcg_any@${k}`] = t.ndcgAny;
    const s = evaluateTurnToSession(rankings, correct, corpusIds, k);
    session[`recall_any@${k}`] = s.recallAny;
    session[`recall_all@${k}`] = s.recallAll;
    session[`ndcg_any@${k}`] = s.ndcgAny;
  }
  return { turn, session };
}
