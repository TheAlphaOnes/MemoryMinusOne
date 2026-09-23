import { MemoryError } from "../errors.js";
import type { LanguageModel } from "../model.js";
import { askJson } from "../model.js";
import type { FileRevision, MemoryPort } from "../port/index.js";
import type { createProfile } from "../profile/index.js";
import type { createVersioning } from "../versioning/index.js";
import { kindForSector, normalizeSector, renderMarkdown, type DurableSector } from "../utilities/index.js";

export type DreamMode = "light" | "standard" | "deep";

type DreamOp =
  | { op: "move"; fromId: string; fact: string; toId: string; toSector: string; reason: string }
  | { op: "shorten"; id: string; facts: string[]; reason: string }
  | { op: "generalize"; id: string; facts: string[]; reason: string }
  | { op: "redact"; id: string; facts: string[]; reason: string }
  | { op: "correct"; id: string; facts: string[]; reason: string }
  | { op: "drop"; id: string; reason: string }
  | { op: "rollup"; fromIds: string[]; toId: string; facts: string[]; reason: string };

const allowed: Record<DreamMode, DreamOp["op"][]> = {
  light: ["move", "shorten", "redact"],
  standard: ["move", "shorten", "redact", "generalize", "correct"],
  deep: ["move", "shorten", "redact", "generalize", "correct", "drop", "rollup"],
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object";
}

function parseOps(value: unknown): DreamOp[] {
  if (!Array.isArray(value)) throw new MemoryError("invalid_dream");
  return value.map((item) => {
    if (!isRecord(item) || typeof item.op !== "string" || typeof item.reason !== "string") {
      throw new MemoryError("invalid_dream");
    }
    return item as DreamOp;
  });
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
      let raw: unknown;
      try {
        raw = await askJson(
        input.model,
        [
          `Mode ${input.mode}. Return a JSON array of operations.`,
          `Allowed ops: ${allowed[input.mode].join(", ")}.`,
          "Each op needs reason. move needs fromId, fact, toId, toSector.",
          "shorten, generalize, redact, correct need id and facts.",
          "drop needs id. rollup needs fromIds, toId, facts.",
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
        );
      } catch {
        throw new MemoryError("invalid_dream");
      }
      let ops: DreamOp[];
      try {
        ops = parseOps(raw);
      } catch (error) {
        if (error instanceof MemoryError && error.code === "invalid_ticket") throw new MemoryError("invalid_dream");
        throw error;
      }
      const committed: Array<{ op: DreamOp["op"]; commitId: string }> = [];
      const rejected: Array<{ op: string; code: string }> = [];
      for (const op of ops) {
        if (!allowed[input.mode].includes(op.op)) {
          rejected.push({ op: op.op, code: "invalid_dream" });
          continue;
        }
        try {
          const written = await applyOp(userId, op, port, versioning);
          committed.push({ op: op.op, commitId: written.commitId });
        } catch (error) {
          rejected.push({ op: op.op, code: error instanceof MemoryError ? error.code : "invalid_dream" });
        }
      }
      if (input.refreshProfile) await profile.refresh(userId, { model: input.model });
      return { committed, rejected };
    },
  };
}

async function applyOp(
  userId: string,
  op: DreamOp,
  port: MemoryPort,
  versioning: ReturnType<typeof createVersioning>,
) {
  if (op.op === "move") {
    const from = await requireFile(port, userId, op.fromId);
    if (!from.facts.includes(op.fact)) throw new MemoryError("unknown_file");
    const sector = normalizeSector(op.toSector);
    const kind = kindForSector(sector);
    if (!kind || kind === "session") throw new MemoryError("unknown_sector");
    const destination = await port.headFile(userId, op.toId);
    const nextDestination: FileRevision | null = destination && !destination.removed ? destination : null;
    if (nextDestination && nextDestination.kind !== kind) throw new MemoryError("invalid_dream");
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
    if (!Array.isArray(op.facts) || op.facts.length === 0) throw new MemoryError("invalid_dream");
    return versioning.commit({
      userId,
      actor: "dream",
      message: op.reason,
      files: [
        {
          fileId: op.toId,
          path: "timeline/weekly/",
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
  if (!Array.isArray(op.facts) || op.facts.length === 0) throw new MemoryError("invalid_dream");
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
