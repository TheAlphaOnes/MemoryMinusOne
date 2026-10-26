import { describe, expect, it } from "vitest";
import { parseLocomo, resolveEvidence, splitEvidence, turnIds } from "../bench/locomo/dataset.ts";
import { aggregate, ndcgAt, scoreQuestion } from "../bench/locomo/score.ts";
import { toFileId } from "../bench/memorybench/provider.ts";

/**
 * The benchmark's numbers are only worth reading if the scorer is right, so
 * these cases are hand-computed rather than snapshotted.
 */
describe("locomo scoring", () => {
  it("scores a hit at rank one as perfect", () => {
    const score = scoreQuestion({
      questionId: "q",
      category: 4,
      ranking: ["d1-3", "d1-4", "d1-5"],
      evidence: ["d1-3"],
      ks: [1, 5],
    });
    expect(score.ranks).toEqual([1]);
    expect(score.hits[1]).toBe(true);
    expect(score.mrr).toBe(1);
    expect(score.ndcg).toBe(1);
  });

  it("scores a hit at rank three as a miss at one and a third of a reciprocal rank", () => {
    const score = scoreQuestion({
      questionId: "q",
      category: 4,
      ranking: ["a", "b", "d1-3"],
      evidence: ["d1-3"],
      ks: [1, 5],
    });
    expect(score.hits[1]).toBe(false);
    expect(score.hits[5]).toBe(true);
    expect(score.mrr).toBeCloseTo(1 / 3, 10);
  });

  it("scores nothing when the evidence is absent", () => {
    const score = scoreQuestion({
      questionId: "q",
      category: 4,
      ranking: ["a", "b"],
      evidence: ["d1-3"],
      ks: [1, 5],
    });
    expect(score.ranks).toEqual([]);
    expect(score.hits[5]).toBe(false);
    expect(score.mrr).toBe(0);
    expect(score.ndcg).toBe(0);
  });

  it("counts every evidence turn, not just the first", () => {
    const score = scoreQuestion({
      questionId: "q",
      category: 1,
      ranking: ["d1-9", "x", "d1-11"],
      evidence: ["d1-9", "d1-11"],
      ks: [10],
    });
    expect(score.ranks).toEqual([1, 3]);
    // DCG = 1 + 1/log2(4) = 1.5, IDCG = 1 + 1/log2(3) = 1.6309
    expect(score.ndcg).toBeCloseTo(1.5 / (1 + 1 / Math.log2(3)), 10);
  });

  it("does not penalise a question for retrieving only part of its evidence", () => {
    // One of two evidence turns at rank one: DCG = 1, IDCG = 1 + 1/log2(3).
    const partial = ndcgAt(["d1-9", "x"], new Set(["d1-9", "d1-11"]), 10);
    expect(partial).toBeCloseTo(1 / (1 + 1 / Math.log2(3)), 10);
    // Both retrieved, so the ranking is ideal.
    expect(ndcgAt(["d1-9", "d1-11"], new Set(["d1-9", "d1-11"]), 10)).toBe(1);
  });

  it("averages recall and mrr across questions", () => {
    const scores = [
      scoreQuestion({ questionId: "a", category: 4, ranking: ["e1"], evidence: ["e1"], ks: [1, 5] }),
      scoreQuestion({ questionId: "b", category: 4, ranking: ["x", "e2"], evidence: ["e2"], ks: [1, 5] }),
      scoreQuestion({ questionId: "c", category: 4, ranking: ["x"], evidence: ["e3"], ks: [1, 5] }),
    ];
    const summary = aggregate(scores, [1, 5]);
    expect(summary.questions).toBe(3);
    expect(summary.recall[1]).toBeCloseTo(1 / 3, 10);
    expect(summary.recall[5]).toBeCloseTo(2 / 3, 10);
    expect(summary.mrr).toBeCloseTo((1 + 0.5 + 0) / 3, 10);
  });
});

describe("locomo dataset", () => {
  const sample = {
    sample_id: "conv-x",
    conversation: {
      speaker_a: "Caroline",
      speaker_b: "Melanie",
      session_1_date_time: "1:56 pm on 8 May, 2023",
      session_1: [
        { speaker: "Caroline", dia_id: "D1:1", text: "Hey Mel!" },
        { speaker: "Melanie", dia_id: "D1:2", text: "Hi! Look at this.", blip_caption: "a painting" },
      ],
      session_2_date_time: "9:00 am on 9 May, 2023",
      session_2: [{ speaker: "Caroline", dia_id: "D2:1", text: "Back again." }],
    },
    qa: [
      { question: "When did Caroline go?", answer: "7 May 2023", category: 2, evidence: ["D1:1"] },
      { question: "Joined ids", answer: "x", category: 1, evidence: ["D1:1; D2:1"] },
      { question: "Broken id", answer: "x", category: 4, evidence: ["D"] },
    ],
  };

  it("reads turns from the nested conversation object", () => {
    const [conversation] = parseLocomo([sample]);
    expect(conversation.sampleId).toBe("conv-x");
    expect(conversation.speakers).toEqual(["Caroline", "Melanie"]);
    expect(conversation.sessions).toHaveLength(2);
    expect(conversation.sessions[0].turns).toHaveLength(2);
    expect(conversation.sessions[0].date).toBe("1:56 pm on 8 May, 2023");
    expect(conversation.sessions[0].turns[1].text).toBe("Hi! Look at this. [shared a photo: a painting]");
    expect(conversation.questions).toHaveLength(3);
  });

  it("splits joined evidence and keeps only ids the conversation contains", () => {
    const [conversation] = parseLocomo([sample]);
    const ids = turnIds(conversation);
    expect([...ids].sort()).toEqual(["D1:1", "D1:2", "D2:1"]);
    expect(splitEvidence(["D1:1; D2:1"])).toEqual(["D1:1", "D2:1"]);
    expect(splitEvidence(["D9:1 D4:4"])).toEqual(["D9:1", "D4:4"]);
    expect(resolveEvidence(conversation.questions[1], ids)).toEqual(["D1:1", "D2:1"]);
    expect(resolveEvidence(conversation.questions[2], ids)).toEqual([]);
  });

  it("maps dialog ids to the file ids the search returns", () => {
    // The ranking holds file ids, so evidence has to be mapped the same way or
    // every question scores zero.
    const [conversation] = parseLocomo([sample]);
    const ids = turnIds(conversation);
    const evidence = resolveEvidence(conversation.questions[0], ids).map(toFileId);
    expect(evidence).toEqual(["d1-1"]);
    expect(toFileId("D22:1")).toBe("d22-1");
    expect(toFileId("conv-x-session-1#0")).toBe("conv-x-session-1-0");
  });
});
