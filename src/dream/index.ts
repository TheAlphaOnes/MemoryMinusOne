import { z } from "zod";
import { MemoryError, type MemoryCode } from "../errors.js";
import type { LanguageModel } from "../model.js";
import { askJson } from "../model.js";
import type { FileRevision, MemoryPort } from "../port/index.js";
import type { createProfile } from "../profile/index.js";
import type { createVersioning } from "../versioning/index.js";
import { durableSectors, kindForSector, normalizeSector, renderMarkdown, type DurableSector } from "../utilities/index.js";

export type DreamMode = "light" | "standard" | "deep";

const text = z.string().trim().min(1);
const facts = z.array(text).min(1);
const opSchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("move"), fromId: text, fact: text, toId: text, toSector: text, reason: text }),
  z.object({ op: z.literal("rewrite"), id: text, facts, reason: text }),
  z.object({ op: z.literal("drop"), id: text, reason: text }),
  z.object({ op: z.literal("rollup"), fromIds: z.array(text).min(1), toId: text, facts, reason: text }),
]);

export type DreamOp = z.infer<typeof opSchema>;

/**
 * A mode decides what a dream may read and whether it may take a file out of
 * HEAD. It does not try to police what a rewrite means: shortening,
 * generalizing, redacting, and correcting all replace one file's facts, and
 * no name the model picks could prove which of them it did. The reason says,
 * and the commit keeps the old wording either way.
 */
const allowed: Record<DreamMode, DreamOp["op"][]> = {
  light: ["move", "rewrite"],
  standard: ["move", "rewrite"],
  deep: ["move", "rewrite", "drop", "rollup"],
};

const guidance: Record<DreamMode, string> = {
  light: "Keep rewrites small: shorten wording and replace one-time secrets with generic wording.",
  standard: "Rewrites may also generalize an example into a lasting trait, or replace a wrong claim with a dated correction.",
  deep: "You may also drop a file whose plan is over, and roll daily files into a weekly file.",
};

/**
 * The whole answer is parsed before anything is written. One malformed
 * operation means the model did not follow the contract, so the dream is
 * refused rather than half-applied on a guess about what it meant.
 */
function parseOps(value: unknown): DreamOp[] {
  const parsed = z.array(opSchema).safeParse(value);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue && issue.path.length > 0 ? `${issue.path.join(".")}: ` : "";
    throw new MemoryError("invalid_dream", `${where}${issue?.message ?? "malformed operations"}`);
  }
  return parsed.data;
}

export function createDream(
  port: MemoryPort,
  versioning: ReturnType<typeof createVersioning>,
  profile: ReturnType<typeof createProfile>,
) {
  return {
    async run(
      userId: string,
      input: { mode: DreamMode; model?: LanguageModel; refreshProfile?: boolean },
    ) {
      if (!input.model) throw new MemoryError("model_required");
      const heads = (await port.headFiles(userId)).filter((file) => !file.removed);
      const log = await port.log(userId);
      const lastDream = log.find((commit) => commit.actor === "dream");
      const readable =
        input.mode === "light"
          ? heads.filter((file) => !lastDream || file.committedAt > lastDream.createdAt)
          : heads;
      const sectors = Object.entries(durableSectors)
        .map(([sector, kind]) => `${sector} (${kind})`)
        .join(", ");
      const raw = await askJson(
        input.model,
        [
          `Mode ${input.mode}. Return a JSON array of operations.`,
          `Allowed ops: ${allowed[input.mode].join(", ")}.`,
          "Each op needs reason. move needs fromId, fact, toId, toSector.",
          "rewrite needs id and facts: the file's complete new fact list.",
          guidance[input.mode],
          "drop needs id. rollup needs fromIds, toId, facts.",
          `Sectors: ${sectors}.`,
          readable
            .map((file) =>
              renderMarkdown({
                id: file.fileId,
                kind: file.kind,
                aliases: file.aliases,
                facts: file.facts,
                links: file.links,
              }),
            )
            .join("\n\n"),
        ].join("\n"),
        "invalid_dream",
      );
      const ops = parseOps(raw);
      const committed: Array<{ op: DreamOp["op"]; commitId: string }> = [];
      const rejected: Array<{ op: DreamOp["op"]; code: MemoryCode }> = [];
      for (const op of ops) {
        if (!allowed[input.mode].includes(op.op)) {
          rejected.push({ op: op.op, code: "invalid_dream" });
          continue;
        }
        try {
          const written = await applyOp(userId, op, port, versioning);
          committed.push({ op: op.op, commitId: written.commitId });
        } catch (error) {
          if (!(error instanceof MemoryError)) throw error;
          rejected.push({ op: op.op, code: error.code });
        }
      }
      if (input.refreshProfile) await profile.refresh(userId, { model: input.model });
      return { committed, rejected };
    },
  };
}

const weekly: DurableSector = "timeline/weekly/";

async function applyOp(
  userId: string,
  op: DreamOp,
  port: MemoryPort,
  versioning: ReturnType<typeof createVersioning>,
) {
  if (op.op === "move") {
    if (op.fromId === op.toId) throw new MemoryError("invalid_dream", "a move needs two different files");
    const from = await requireFile(port, userId, op.fromId);
    if (!from.facts.includes(op.fact)) throw new MemoryError("invalid_dream", `${op.fromId} does not hold that fact`);
    const sector = normalizeSector(op.toSector);
    const kind = kindForSector(sector);
    if (!kind || kind === "session") throw new MemoryError("unknown_sector");
    const destination = await port.headFile(userId, op.toId);
    const nextDestination: FileRevision | null = destination && !destination.removed ? destination : null;
    // An existing destination stays where it is: a move adds a fact, it does
    // not relocate the file that receives it.
    if (nextDestination && (nextDestination.kind !== kind || nextDestination.path !== sector)) {
      throw new MemoryError("invalid_dream", `${op.toId} is not in ${sector}`);
    }
    return versioning.commit({
      userId,
      actor: "dream",
      message: op.reason,
      files: [
        { ...body(from), facts: from.facts.filter((fact) => fact !== op.fact), removed: false },
        {
          fileId: op.toId,
          path: sector as DurableSector,
          kind,
          aliases: nextDestination?.aliases ?? [],
          facts: [...(nextDestination?.facts ?? []), op.fact],
          links: nextDestination?.links ?? [],
          removed: false,
        },
      ],
    });
  }
  if (op.op === "drop") {
    const file = await requireFile(port, userId, op.id);
    return versioning.commit({
      userId,
      actor: "dream",
      message: op.reason,
      files: [{ ...body(file), removed: true }],
    });
  }
  if (op.op === "rollup") {
    // A rollup writes a weekly timeline file. Replacing an earlier weekly
    // rollup is allowed; overwriting a person or a preference that happens to
    // share the id is not.
    const existing = await port.headFile(userId, op.toId);
    if (existing && !existing.removed && existing.path !== weekly) {
      throw new MemoryError("invalid_dream", `${op.toId} is not a weekly timeline file`);
    }
    return versioning.commit({
      userId,
      actor: "dream",
      message: op.reason,
      files: [
        {
          fileId: op.toId,
          path: weekly,
          kind: "timeline",
          aliases: [],
          facts: op.facts,
          links: op.fromIds,
          removed: false,
        },
      ],
    });
  }
  const file = await requireFile(port, userId, op.id);
  return versioning.commit({
    userId,
    actor: "dream",
    message: op.reason,
    files: [{ ...body(file), facts: op.facts, removed: false }],
  });
}

function body(file: FileRevision) {
  return {
    fileId: file.fileId,
    path: file.path,
    kind: file.kind,
    aliases: file.aliases,
    facts: file.facts,
    links: file.links,
  };
}

async function requireFile(port: MemoryPort, userId: string, fileId: string): Promise<FileRevision> {
  const file = await port.headFile(userId, fileId);
  if (!file || file.removed) throw new MemoryError("unknown_file");
  return file;
}
