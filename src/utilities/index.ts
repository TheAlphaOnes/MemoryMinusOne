import { randomBytes } from "node:crypto";
import { z } from "zod";
import { MemoryError } from "../errors.js";

export const durableSectors = {
  "entities/people/": "person",
  "entities/orgs/": "organization",
  "knowledge/facts/": "fact",
  "knowledge/preferences/": "preference",
  "knowledge/decisions/": "decision",
  "comms/phone/": "conversation",
  "timeline/daily/": "timeline",
  "timeline/weekly/": "timeline",
  "workstreams/active/": "workstream",
  "workstreams/completed/": "workstream",
} as const;

export const sessionSector = "sessions/";

export type DurableSector = keyof typeof durableSectors;
export type Kind = (typeof durableSectors)[DurableSector] | "session";
export type Sector = DurableSector | typeof sessionSector;

export function normalizeSector(path: string): string {
  const trimmed = path.trim().replace(/^\/+|\/+$/g, "");
  return trimmed.length === 0 ? "" : `${trimmed}/`;
}

export function kindForSector(sector: string): Kind | null {
  const normalized = normalizeSector(sector) as Sector;
  if (normalized === sessionSector) return "session";
  return durableSectors[normalized as DurableSector] ?? null;
}

export function isDurableSector(sector: string): sector is DurableSector {
  return normalizeSector(sector) in durableSectors;
}

export type FileBody = {
  id: string;
  kind: string;
  aliases: string[];
  facts: string[];
  links: string[];
};

export function renderMarkdown(file: FileBody): string {
  const facts = file.facts.map((fact) => `- ${fact}`).join("\n");
  const links = file.links.map((id) => `- Related: [[${id}]]`).join("\n");
  const body = [facts, links].filter((part) => part.length > 0).join("\n");
  return `---\nid: ${file.id}\ntype: ${file.kind}\naliases: [${file.aliases.join(", ")}]\n---\n${body}${body.length > 0 ? "\n" : ""}`;
}

export function parseMarkdown(markdown: string): FileBody {
  const match = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(markdown);
  if (!match) throw new MemoryError("invalid_ticket", "markdown has no header");
  const header = match[1] ?? "";
  const body = match[2] ?? "";
  const id = /^id:\s*(.+)$/m.exec(header)?.[1]?.trim();
  const kind = /^type:\s*(.+)$/m.exec(header)?.[1]?.trim();
  const aliasLine = /^aliases:\s*\[(.*)\]$/m.exec(header)?.[1] ?? "";
  if (!id || !kind) throw new MemoryError("invalid_ticket", "markdown header is incomplete");
  const aliases = aliasLine
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  const facts: string[] = [];
  const links: string[] = [];
  for (const line of body.split("\n")) {
    if (!line.startsWith("- ")) continue;
    const text = line.slice(2);
    const link = /^Related:\s*\[\[(.+)\]\]$/.exec(text);
    if (link?.[1]) links.push(link[1]);
    else facts.push(text);
  }
  return { id, kind, aliases, facts, links };
}

/**
 * A row id: 128 random bits as hex. Commit, revision, and decision ids are
 * primary keys shared by every user, so they need enough width that a
 * collision, which would abort the write, is not a practical concern.
 */
export function newId(): string {
  return randomBytes(16).toString("hex");
}

export function slugId(title: string): string {
  const id = title
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9-]/g, "")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  if (id.length === 0) throw new MemoryError("invalid_ticket", "title did not yield an id");
  return id;
}

export type Ranked = {
  fileId: string;
  section: string;
  kind: string;
  reliable: boolean;
  aliases: string[];
  factsText: string;
  at: string;
  /** Identifies this exact revision, so a cache keyed on it cannot go stale. */
  key: string;
};

/**
 * Words too common to say anything about which file a query means. Without
 * this list, "what did I say about pasta" would rank files by "what" and "I".
 */
const stopwords = new Set(
  (
    "a an and are as at be been but by can could did do does for from had has have how i if in into is it its " +
    "me my of on or our so than that the their them then there these they this to was we were what when where " +
    "which who whom why will with would you your about any all am also just more most no not only other some such very"
  ).split(" "),
);

/** Lowercased words and numbers, without punctuation or stopwords. Not stemmed: noodle does not match noodles. */
export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((token) => token.length > 0 && !stopwords.has(token));
}

/**
 * The exact tiers: the whole query is the file id (0), one alias (1), or one
 * path segment (2). A file that only shares words with the query is ranked by
 * rankLexical instead, and gets tier 3.
 */
export function lexicalTier(query: string, file: Ranked): number | null {
  const q = query.trim().toLowerCase();
  if (file.fileId.toLowerCase() === q) return 0;
  if (file.aliases.some((alias) => alias.toLowerCase() === q)) return 1;
  const segments = file.section.split("/").filter((part) => part.length > 0);
  if (segments.some((segment) => segment.toLowerCase() === q)) return 2;
  return null;
}

/**
 * BM25 (k1 1.2, b 0.75, the always-positive idf) of each file's facts
 * against the query's words, over this set of files. Files that share no
 * word with the query are left out.
 */
function bm25(queryTokens: string[], files: Ranked[]): Map<string, number> {
  const scores = new Map<string, number>();
  if (queryTokens.length === 0 || files.length === 0) return scores;
  const k1 = 1.2;
  const b = 0.75;
  const wanted = new Set(queryTokens);
  const docs = files.map((file) => {
    const tokens = tokenize(file.factsText);
    const counts = new Map<string, number>();
    for (const token of tokens) if (wanted.has(token)) counts.set(token, (counts.get(token) ?? 0) + 1);
    return { file, length: tokens.length, counts };
  });
  const average = docs.reduce((total, doc) => total + doc.length, 0) / docs.length || 1;
  const idf = new Map<string, number>();
  for (const token of wanted) {
    const containing = docs.filter((doc) => doc.counts.has(token)).length;
    idf.set(token, Math.log(1 + (docs.length - containing + 0.5) / (containing + 0.5)));
  }
  for (const doc of docs) {
    let score = 0;
    for (const token of queryTokens) {
      const tf = doc.counts.get(token) ?? 0;
      if (tf === 0) continue;
      score += ((idf.get(token) ?? 0) * tf * (k1 + 1)) / (tf + k1 * (1 - b + (b * doc.length) / average));
    }
    if (score > 0) scores.set(doc.file.fileId, score);
  }
  return scores;
}

export type LexicalHit = Ranked & { tier: number; score: number };

/**
 * Exact matches first, by tier. Then files that share words with the query,
 * by BM25. score is in 0..1 so it can be combined with an embedding score:
 * tiers 0, 1, 2 are 1, 0.75, 0.5, and word matches scale up to 0.25 for the
 * best one in this set.
 */
export function rankLexical(query: string, files: Ranked[], limit: number): LexicalHit[] {
  const q = query.trim();
  if (q.length === 0) throw new MemoryError("invalid_query");
  const words = bm25(tokenize(q), files);
  const best = Math.max(0, ...words.values());
  const hits = files.flatMap((file): LexicalHit[] => {
    const tier = lexicalTier(q, file);
    if (tier !== null) return [{ ...file, tier, score: lexicalScore(tier) }];
    const match = words.get(file.fileId);
    return match === undefined ? [] : [{ ...file, tier: 3, score: (0.25 * match) / best }];
  });
  hits.sort((a, b) => {
    if (a.tier !== b.tier) return a.tier - b.tier;
    if (a.reliable !== b.reliable) return a.reliable ? -1 : 1;
    if (a.score !== b.score) return b.score - a.score;
    const aAliases = a.aliases.filter((alias) => alias.toLowerCase() === q.toLowerCase()).length;
    const bAliases = b.aliases.filter((alias) => alias.toLowerCase() === q.toLowerCase()).length;
    if (aAliases !== bAliases) return bAliases - aAliases;
    return b.at.localeCompare(a.at);
  });
  return hits.slice(0, limit);
}

export function cosine(left: number[], right: number[]): number {
  const length = Math.min(left.length, right.length);
  let dot = 0;
  let leftNorm = 0;
  let rightNorm = 0;
  for (let index = 0; index < length; index += 1) {
    const l = left[index] ?? 0;
    const r = right[index] ?? 0;
    dot += l * r;
    leftNorm += l * l;
    rightNorm += r * r;
  }
  if (leftNorm === 0 || rightNorm === 0) return 0;
  return dot / (Math.sqrt(leftNorm) * Math.sqrt(rightNorm));
}

/** The score of an exact tier. Word matches are scored by rankLexical. */
export function lexicalScore(tier: number): number {
  if (tier === 0) return 1;
  if (tier === 1) return 0.75;
  return 0.5;
}

export function combineScores(lexical: number, embedding: number, weights: { lexical: number; embedding: number }): number {
  if (weights.lexical < 0 || weights.embedding < 0 || (weights.lexical === 0 && weights.embedding === 0)) {
    throw new MemoryError("invalid_weights");
  }
  return weights.lexical * lexical + weights.embedding * embedding;
}

export function readJson(text: string): unknown {
  const trimmed = text.trim();
  const startObject = trimmed.indexOf("{");
  const startArray = trimmed.indexOf("[");
  const start =
    startObject === -1 ? startArray : startArray === -1 ? startObject : Math.min(startObject, startArray);
  if (start === -1) throw new MemoryError("invalid_ticket", "model did not return json");
  const end = Math.max(trimmed.lastIndexOf("}"), trimmed.lastIndexOf("]"));
  if (end < start) throw new MemoryError("invalid_ticket", "model did not return json");
  return JSON.parse(trimmed.slice(start, end + 1)) as unknown;
}

const text = z.string().trim().min(1);
const texts = z.array(text);

/**
 * A model fills keys it has no value for with null. Null means "not given",
 * so it is removed before the shape is checked rather than rejected.
 */
function withoutNulls(value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== null));
}

const ticketFields = {
  sector: text.optional(),
  title: text.optional(),
  fileId: text.optional(),
  facts: texts.min(1),
  aliases: texts.optional(),
  links: texts.optional(),
  reason: text,
};

const ticketSchema = z.preprocess(
  withoutNulls,
  z.discriminatedUnion("action", [
    z.object({ action: z.literal("store"), ...ticketFields }),
    z.object({ action: z.literal("correct"), supersedes: text, ...ticketFields }),
    z.object({ action: z.literal("drop"), reason: text }),
    z.object({ action: z.literal("defer"), reason: text }),
  ]),
);

/**
 * A ticket names a sector, not a kind: the kind is fixed by the sector, so
 * asking for both only added a way to disagree. A `type` key from an older
 * caller is dropped like any other unknown key.
 *
 * A ticket whose shape has been checked. Whether its sector, kind, and target
 * exist is decided by apply, which can name the failure more precisely.
 */
export type ParsedTicket = z.infer<typeof ticketSchema>;

/** Parse anything a plugin or a caller handed us into a ticket, or refuse it. */
export function parseTicket(value: unknown): ParsedTicket {
  const parsed = ticketSchema.safeParse(value);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue && issue.path.length > 0 ? `${issue.path.join(".")}: ` : "";
    throw new MemoryError("invalid_ticket", `${where}${issue?.message ?? "malformed ticket"}`);
  }
  return parsed.data;
}

/** True when every entry is a string, which is the only shape a file field may hold. */
export function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}

/**
 * Words that carry no memory on their own: greetings, acknowledgements,
 * laughter, hesitation, and the glue words around them. A message made only
 * of these has nothing to file.
 */
const filler = new Set(
  (
    "hi hello hey heya hiya yo sup howdy hii hiii " +
    "thanks thank thx ty tysm cheers welcome np " +
    "ok okay okey k kk okk alright fine sure right " +
    "yes yeah yea yep yup ya no nope nah " +
    "cool nice great good awesome perfect amazing sweet neat lovely " +
    "lol lmao lmfao rofl haha hahaha hehe heh xd " +
    "hmm hm hmmm um umm uh uhh oh ohh ah ahh aha wow whoa oops " +
    "bye goodbye cya later night morning evening afternoon gn gm " +
    "please pls plz sorry got it gotcha see sounds makes sense noted done " +
    "i me you u it that this so and too very much really just a an the is was"
  ).split(" "),
);

export type ScreenResult = { keep: true } | { keep: false; reason: "empty" | "no_content" };

/**
 * A free first pass before decide: no model, no query. It only turns away a
 * message that holds nothing to remember (empty, or nothing but filler such
 * as "ok thanks!" or "haha nice"). Anything with a content word is kept and
 * left for decide to judge, because dropping a real memory here would be
 * silent and permanent, while letting small talk through only costs one
 * decide call.
 */
export function screenText(text: string): ScreenResult {
  const words = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  if (words.length === 0) return { keep: false, reason: "empty" };
  if (words.every((word) => filler.has(word))) return { keep: false, reason: "no_content" };
  return { keep: true };
}
