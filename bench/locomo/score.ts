/**
 * Retrieval scoring for LoCoMo.
 *
 * LoCoMo annotates every question with the dialog ids that contain its answer,
 * so relevance is known rather than judged. That makes these numbers
 * reproducible: the same ranking always scores the same, and no model sits
 * between the retrieval and the score.
 */

export type QuestionScore = {
  questionId: string;
  category: number;
  /** 1-based rank of each evidence turn that was retrieved, ascending. */
  ranks: number[];
  /** Whether at least one evidence turn appeared in the top k. */
  hits: Record<number, boolean>;
  /** Reciprocal rank of the first evidence turn, 0 when none was retrieved. */
  mrr: number;
  /** Binary-relevance nDCG at the largest k. */
  ndcg: number;
};

export type Aggregate = {
  questions: number;
  recall: Record<number, number>;
  mrr: number;
  ndcg: number;
};

export const DEFAULT_KS = [1, 5, 10, 30] as const;

function discount(position: number): number {
  // position is 1-based; the first result has the largest weight.
  return 1 / Math.log2(position + 1);
}

/**
 * nDCG with binary relevance. The ideal ranking puts as many evidence turns at
 * the top as the question has, capped by k, so a question with three evidence
 * turns is not penalised for retrieving only one of them at rank 1.
 */
export function ndcgAt(ranking: string[], evidence: Set<string>, k: number): number {
  const limit = Math.min(k, ranking.length);
  let dcg = 0;
  for (let index = 0; index < limit; index += 1) {
    if (evidence.has(ranking[index])) dcg += discount(index + 1);
  }
  const ideal = Math.min(evidence.size, k);
  let idcg = 0;
  for (let position = 1; position <= ideal; position += 1) idcg += discount(position);
  return idcg === 0 ? 0 : dcg / idcg;
}

export function scoreQuestion(input: {
  questionId: string;
  category: number;
  ranking: string[];
  evidence: string[];
  ks?: readonly number[];
}): QuestionScore {
  const ks = input.ks ?? DEFAULT_KS;
  const evidence = new Set(input.evidence);
  const ranks: number[] = [];

  for (let index = 0; index < input.ranking.length; index += 1) {
    if (evidence.has(input.ranking[index])) ranks.push(index + 1);
  }

  const hits: Record<number, boolean> = {};
  for (const k of ks) hits[k] = ranks.some((rank) => rank <= k);

  return {
    questionId: input.questionId,
    category: input.category,
    ranks,
    hits,
    mrr: ranks.length > 0 ? 1 / ranks[0] : 0,
    ndcg: ndcgAt(input.ranking, evidence, Math.max(...ks)),
  };
}

export function aggregate(scores: QuestionScore[], ks: readonly number[] = DEFAULT_KS): Aggregate {
  const recall: Record<number, number> = {};
  for (const k of ks) recall[k] = 0;
  if (scores.length === 0) return { questions: 0, recall, mrr: 0, ndcg: 0 };

  let mrr = 0;
  let ndcg = 0;
  for (const score of scores) {
    for (const k of ks) if (score.hits[k]) recall[k] += 1;
    mrr += score.mrr;
    ndcg += score.ndcg;
  }

  for (const k of ks) recall[k] /= scores.length;
  return { questions: scores.length, recall, mrr: mrr / scores.length, ndcg: ndcg / scores.length };
}

export function groupByCategory(scores: QuestionScore[]): Map<number, QuestionScore[]> {
  const groups = new Map<number, QuestionScore[]>();
  for (const score of scores) {
    const group = groups.get(score.category) ?? [];
    group.push(score);
    groups.set(score.category, group);
  }
  return groups;
}
