import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/**
 * LoCoMo is the long-term conversational memory benchmark from
 * snap-research/locomo, and the dataset MemoryBench runs. Ten conversations,
 * 5,882 turns, 1,986 questions, each question annotated with the dialog ids
 * that contain its answer.
 *
 * The evidence field is the reason this benchmark can be scored without a
 * judge: it names the exact turns, so retrieval is checked against ground
 * truth rather than against a model's opinion.
 */
export const LOCOMO_URL =
  "https://raw.githubusercontent.com/snap-research/locomo/main/data/locomo10.json";

export const LOCOMO_PATH = join(process.cwd(), "bench", "locomo", "data", "locomo10.json");

export type LocomoTurn = {
  diaId: string;
  speaker: string;
  text: string;
  sessionIndex: number;
  date: string | null;
};

export type LocomoSession = {
  sessionId: string;
  index: number;
  date: string | null;
  turns: LocomoTurn[];
};

export type LocomoQuestion = {
  questionId: string;
  question: string;
  answer: string;
  category: number;
  evidence: string[];
};

export type LocomoConversation = {
  sampleId: string;
  speakers: [string, string];
  sessions: LocomoSession[];
  questions: LocomoQuestion[];
};

/** Category ids as the dataset defines them. */
export const LOCOMO_CATEGORIES: Record<number, string> = {
  1: "multi-hop",
  2: "temporal",
  3: "open-domain",
  4: "single-hop",
  5: "adversarial",
};

/** Adversarial questions have no answer in the conversation, so they cannot be scored for retrieval. */
export const LOCOMO_UNSCORED_CATEGORY = 5;

type RawTurn = { speaker?: string; dia_id?: string; text?: string; blip_caption?: string };
type RawQuestion = { question?: string; answer?: unknown; category?: number; evidence?: unknown[] };
type RawConversation = Record<string, unknown> & { speaker_a?: string; speaker_b?: string };
type RawSample = { sample_id?: unknown; conversation?: RawConversation; qa?: RawQuestion[] };

function asString(value: unknown): string {
  return typeof value === "string" ? value : value == null ? "" : String(value);
}

/**
 * Evidence entries are mostly clean dialog ids, but the release contains a few
 * joined or truncated ones ("D8:6; D9:17", "D9:1 D4:4", "D"). Splitting on
 * both separators recovers the ids that are there and drops the ones that are
 * not, so a malformed entry costs one id rather than the whole question.
 */
export function splitEvidence(evidence: unknown[]): string[] {
  return evidence
    .flatMap((entry) => asString(entry).split(/[;\s]+/))
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

export function parseLocomo(raw: unknown): LocomoConversation[] {
  if (!Array.isArray(raw)) throw new Error("LoCoMo dataset is not an array");

  return raw.map((item, sampleIndex) => {
    const sample = item as RawSample;
    const conversation = sample.conversation ?? {};
    const sampleId = asString(sample.sample_id) || `sample-${sampleIndex}`;
    const sessions: LocomoSession[] = [];

    for (let index = 1; index <= 100; index += 1) {
      const turns = conversation[`session_${index}`];
      if (!Array.isArray(turns)) break;
      const date = asString(conversation[`session_${index}_date_time`]) || null;
      sessions.push({
        sessionId: `${sampleId}-session-${index}`,
        index,
        date,
        turns: (turns as RawTurn[]).map((turn) => ({
          diaId: asString(turn.dia_id),
          speaker: asString(turn.speaker),
          text: [asString(turn.text), turn.blip_caption ? `[shared a photo: ${turn.blip_caption}]` : ""]
            .filter((part) => part.length > 0)
            .join(" "),
          sessionIndex: index,
          date,
        })),
      });
    }

    const questions: LocomoQuestion[] = (sample.qa ?? []).map((qa, index) => ({
      questionId: `${sampleId}-q${index}`,
      question: asString(qa.question),
      answer: asString(qa.answer),
      category: typeof qa.category === "number" ? qa.category : 0,
      evidence: splitEvidence(qa.evidence ?? []),
    }));

    return {
      sampleId,
      speakers: [asString(conversation.speaker_a), asString(conversation.speaker_b)],
      sessions,
      questions,
    };
  });
}

export function loadLocomo(path: string = LOCOMO_PATH): LocomoConversation[] {
  if (!existsSync(path)) {
    throw new Error(
      `LoCoMo dataset not found at ${path}. Run \`pnpm bench:locomo --download\` or fetch ${LOCOMO_URL}.`,
    );
  }
  return parseLocomo(JSON.parse(readFileSync(path, "utf8")));
}

export async function downloadLocomo(path: string = LOCOMO_PATH): Promise<void> {
  const response = await fetch(LOCOMO_URL);
  if (!response.ok) throw new Error(`Failed to download LoCoMo: ${response.status}`);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, await response.text());
}

/** The dialog ids that actually exist in a conversation, so evidence can be checked against them. */
export function turnIds(conversation: LocomoConversation): Set<string> {
  const ids = new Set<string>();
  for (const session of conversation.sessions) {
    for (const turn of session.turns) ids.add(turn.diaId);
  }
  return ids;
}

/** Evidence restricted to ids the conversation actually contains. */
export function resolveEvidence(question: LocomoQuestion, ids: Set<string>): string[] {
  return question.evidence.filter((id) => ids.has(id));
}
