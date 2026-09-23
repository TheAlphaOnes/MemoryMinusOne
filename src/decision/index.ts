import { MemoryError } from "../errors.js";
import type { LanguageModel } from "../model.js";
import { askJson } from "../model.js";
import type { MemoryPort, SessionRow } from "../port/index.js";
import type { createVersioning } from "../versioning/index.js";
import {
  durableSectors,
  isDurableSector,
  kindForSector,
  normalizeSector,
  slugId,
  type DurableSector,
  type Kind,
} from "../utilities/index.js";

export type DecisionInput = {
  userId: string;
  source: "turn" | "session" | "developer";
  text: string;
  sessionId?: string;
  occurredAt?: string;
};

export type DecisionAction = "store" | "drop" | "correct" | "defer";

export type DecisionTicket = {
  action: DecisionAction;
  sector?: string;
  type?: Kind;
  title?: string;
  fileId?: string;
  facts?: string[];
  aliases?: string[];
  links?: string[];
  supersedes?: string;
  reason: string;
};

export type SessionDirective = {
  sessionId: string;
  reliable: false;
  anchors: string[];
  openLoops: string[];
  identifiers: string[];
  completed: string[];
  writtenAt: string | null;
};

export type DecisionPlugin = {
  decide(input: DecisionInput, ctx: { model?: LanguageModel; session: SessionDirective | null }): Promise<DecisionTicket>;
};

type Versioning = ReturnType<typeof createVersioning>;

const actions: DecisionAction[] = ["store", "drop", "correct", "defer"];

export function formulaDecisionPlugin(
  rules: Array<{
    test: (input: DecisionInput, session: SessionDirective | null) => boolean;
    ticket: DecisionTicket;
  }>,
): DecisionPlugin {
  return {
    async decide(input, ctx) {
      for (const rule of rules) {
        if (rule.test(input, ctx.session)) return rule.ticket;
      }
      return { action: "defer", reason: "no formula matched" };
    },
  };
}

export function llmDecisionPlugin(): DecisionPlugin {
  return {
    async decide(input, ctx) {
      if (!ctx.model) throw new MemoryError("model_required");
      const sectors = Object.entries(durableSectors)
        .map(([sector, kind]) => `${sector} (${kind})`)
        .join(", ");
      const raw = await askJson(
        ctx.model,
        [
          "Return one JSON object and nothing else.",
          "Keys: action, sector, type, title, fileId, facts, aliases, links, supersedes, reason.",
          "action is store, drop, correct, or defer. reason is required.",
          `Durable sectors: ${sectors}.`,
          "Do not use sector sessions/ or type session. The attached session is not a fact.",
          `Session: ${JSON.stringify(ctx.session)}`,
          `Text: ${input.text}`,
        ].join("\n"),
      );
      if (!raw || typeof raw !== "object") throw new MemoryError("invalid_ticket");
      return raw as DecisionTicket;
    },
  };
}

function directive(session: SessionRow | null): SessionDirective | null {
  if (!session) return null;
  return {
    sessionId: session.sessionId,
    reliable: false,
    anchors: session.anchors,
    openLoops: session.openLoops,
    identifiers: session.identifiers,
    completed: session.completed,
    writtenAt: session.writtenAt,
  };
}

function requireReason(ticket: DecisionTicket): void {
  if (typeof ticket.reason !== "string" || ticket.reason.trim().length === 0) {
    throw new MemoryError("invalid_ticket");
  }
  if (!actions.includes(ticket.action)) throw new MemoryError("invalid_ticket");
}

export function createDecision(port: MemoryPort, versioning: Versioning, fallback?: DecisionPlugin) {
  return {
    async decide(userId: string, input: Omit<DecisionInput, "userId">, options?: { model?: LanguageModel; plugin?: DecisionPlugin }) {
      const plugin = options?.plugin ?? fallback;
      if (!plugin) throw new MemoryError("plugin_required");
      const session = input.sessionId ? await port.readSession(userId, input.sessionId) : null;
      const ticket = await plugin.decide({ ...input, userId }, { model: options?.model, session: directive(session) });
      requireReason(ticket);
      return ticket;
    },
    async apply(userId: string, ticket: DecisionTicket) {
      requireReason(ticket);
      if (ticket.action === "drop" || ticket.action === "defer") {
        await port.insertDecision({
          userId,
          action: ticket.action,
          reason: ticket.reason,
          ticket,
          commitId: null,
          createdAt: new Date().toISOString(),
        });
        return { commitId: null as string | null };
      }
      if (normalizeSector(ticket.sector ?? "") === "sessions/" || ticket.type === "session") {
        throw new MemoryError("invalid_ticket");
      }
      if (!ticket.facts || ticket.facts.length === 0) throw new MemoryError("invalid_ticket");
      const links = ticket.links ?? [];
      if (ticket.action === "store") {
        if (!ticket.sector) throw new MemoryError("unknown_sector");
        const sector = normalizeSector(ticket.sector);
        if (!isDurableSector(sector)) throw new MemoryError("unknown_sector");
        const kind = kindForSector(sector);
        if (!kind || (ticket.type && ticket.type !== kind)) throw new MemoryError("invalid_ticket");
        const fileId = ticket.fileId ?? (ticket.title ? slugId(ticket.title) : "");
        if (!fileId) throw new MemoryError("invalid_ticket");
        const existing = await port.headFile(userId, fileId);
        if (existing && !existing.removed) throw new MemoryError("file_exists");
        const written = await versioning.commit({
          userId,
          actor: "decision",
          message: ticket.reason,
          files: [
            {
              fileId,
              path: sector as DurableSector,
              kind,
              aliases: ticket.aliases ?? [],
              facts: ticket.facts,
              links,
              removed: false,
            },
          ],
        });
        await port.insertDecision({
          userId,
          action: ticket.action,
          reason: ticket.reason,
          ticket: { ...ticket, fileId },
          commitId: written.commitId,
          createdAt: new Date().toISOString(),
        });
        return written;
      }
      if (!ticket.supersedes) throw new MemoryError("invalid_ticket");
      const current = await port.headFile(userId, ticket.supersedes);
      if (!current || current.removed) throw new MemoryError("unknown_file");
      const sector = ticket.sector ? normalizeSector(ticket.sector) : current.path;
      if (!isDurableSector(sector)) throw new MemoryError("unknown_sector");
      const kind = kindForSector(sector);
      if (!kind || (ticket.type && ticket.type !== kind)) throw new MemoryError("invalid_ticket");
      const written = await versioning.commit({
        userId,
        actor: "decision",
        message: ticket.reason,
        files: [
          {
            fileId: current.fileId,
            path: sector,
            kind,
            aliases: ticket.aliases ?? current.aliases,
            facts: ticket.facts,
            links: ticket.links ?? current.links,
            removed: false,
          },
        ],
      });
      await port.insertDecision({
        userId,
        action: ticket.action,
        reason: ticket.reason,
        ticket,
        commitId: written.commitId,
        createdAt: new Date().toISOString(),
      });
      return written;
    },
  };
}
