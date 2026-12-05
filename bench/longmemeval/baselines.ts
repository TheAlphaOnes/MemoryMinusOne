/**
 * The two flat retrievers the LongMemEval paper compares against, so a run
 * shows whether the library's ranking beats a plain one on the same corpus.
 */

/**
 * rank_bm25's BM25Okapi (k1 1.5, b 0.75, epsilon 0.25) over the paper's
 * tokenization, a split on single spaces with no lowercasing. Ties keep
 * numpy's order: argsort ascending, reversed, so a later index comes first.
 */
export function bm25Rank(corpus: string[], query: string): number[] {
  const k1 = 1.5;
  const b = 0.75;
  const epsilon = 0.25;
  const docs = corpus.map((text) => text.split(" "));
  const lengths = docs.map((doc) => doc.length);
  const avgdl = lengths.reduce((total, length) => total + length, 0) / Math.max(1, docs.length);
  const frequencies = docs.map((doc) => {
    const counts = new Map<string, number>();
    for (const word of doc) counts.set(word, (counts.get(word) ?? 0) + 1);
    return counts;
  });
  const documentFrequency = new Map<string, number>();
  for (const counts of frequencies) for (const word of counts.keys()) documentFrequency.set(word, (documentFrequency.get(word) ?? 0) + 1);
  const idf = new Map<string, number>();
  let idfSum = 0;
  const negative: string[] = [];
  for (const [word, frequency] of documentFrequency) {
    const value = Math.log(docs.length - frequency + 0.5) - Math.log(frequency + 0.5);
    idf.set(word, value);
    idfSum += value;
    if (value < 0) negative.push(word);
  }
  const floor = epsilon * (idfSum / Math.max(1, idf.size));
  for (const word of negative) idf.set(word, floor);

  const scores = new Array<number>(docs.length).fill(0);
  for (const word of query.split(" ")) {
    const weight = idf.get(word) ?? 0;
    frequencies.forEach((counts, index) => {
      const tf = counts.get(word) ?? 0;
      scores[index] = (scores[index] as number) + (weight * (tf * (k1 + 1))) / (tf + k1 * (1 - b + (b * (lengths[index] as number)) / avgdl));
    });
  }
  return order(scores);
}

/** Cosine similarity of the query vector against each document vector. */
export function denseRank(vectors: number[][], query: number[]): number[] {
  const norm = (vector: number[]) => Math.sqrt(vector.reduce((total, value) => total + value * value, 0)) || 1;
  const queryNorm = norm(query);
  const scores = vectors.map((vector) => {
    let dot = 0;
    for (let index = 0; index < vector.length; index += 1) dot += (vector[index] as number) * (query[index] as number);
    return dot / (norm(vector) * queryNorm);
  });
  return order(scores);
}

function order(scores: number[]): number[] {
  return scores
    .map((score, index) => ({ score, index }))
    .sort((left, right) => right.score - left.score || right.index - left.index)
    .map((entry) => entry.index);
}
