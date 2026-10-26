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

/**
 * A decision model answers choice, yes/no, and scoring questions. It has no
 * decoder, so it cannot write facts: it routes, and the caller supplies the
 * text. See https://docs.ollama.com/api/systemone.
 */
export type SystemOneDecisionOptions = {
  /** The decision model, for example `laya:421m-typed-decisions-mlx-fp16`. */
  model: string;
  /** Defaults to the local Ollama server. */
  baseUrl?: string;
  /** Below this sector confidence the plugin defers rather than guesses. */
  minConfidence?: number;
  /** How to name the file. Defaults to a slug of the first few words. */
  fileId?: (input: DecisionInput) => string;
  /** What to store. Defaults to the input text as a single fact. */
  facts?: (input: DecisionInput) => string[];
};

/**
 * The option names are what the model reads, so they are plain words. Paths
 * like `knowledge/preferences/` scored far worse in testing.
 */
const sectorChoices: Record<string, { sector: DurableSector; description: string }> = {
  person: { sector: "entities/people/", description: "A person the user knows" },
  organization: { sector: "entities/orgs/", description: "A company or institution" },
  fact: { sector: "knowledge/facts/", description: "A general fact about the world" },
  preference: { sector: "knowledge/preferences/", description: "Something the user likes or dislikes" },
  decision: { sector: "knowledge/decisions/", description: "A choice the user made" },
  conversation: { sector: "comms/phone/", description: "A phone call or message exchange" },
  daily: { sector: "timeline/daily/", description: "An event on one particular day" },
  weekly: { sector: "timeline/weekly/", description: "An event spanning a week" },
  active_work: { sector: "workstreams/active/", description: "Work currently in progress" },
  done_work: { sector: "workstreams/completed/", description: "Work already finished" },
};

const sectorCriteria = Object.fromEntries(
  Object.entries(sectorChoices).map(([name, entry]) => [name, entry.description]),
);

const actionDescriptions = {
  store: "Keep it as a new durable memory",
  correct: "Replace an existing memory",
  drop: "Discard it, not worth keeping",
  defer: "Not sure yet",
};

type SystemOneAnswer = {
  type?: string;
  choice?: string;
  confidence?: number;
};

export function systemOneDecisionPlugin(options: SystemOneDecisionOptions): DecisionPlugin {
  const baseUrl = options.baseUrl ?? "http://127.0.0.1:11434";
  const minConfidence = options.minConfidence ?? 0.25;

  return {
    async decide(input) {
      const response = await fetch(`${baseUrl}/v1/systemone`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          model: options.model,
          state: input.text,
          questions: {
            action: {
              type: "choice",
              instructions: "What should happen to this statement?",
              criteria: actionDescriptions,
            },
            sector: {
              type: "choice",
              instructions: "Where should this be filed?",
              criteria: sectorCriteria,
            },
          },
        }),
      });
      if (!response.ok) {
        throw new MemoryError("invalid_ticket", `systemone returned ${response.status}`);
      }

      const body = (await response.json()) as { answers?: Record<string, SystemOneAnswer> };
      const action = body.answers?.action?.choice;
      const chosen = body.answers?.sector?.choice;
      const confidence = body.answers?.sector?.confidence ?? 0;

      if (action !== "store" && action !== "correct" && action !== "drop" && action !== "defer") {
        throw new MemoryError("invalid_ticket", "systemone did not return an action");
      }
      if (action === "drop" || action === "defer") {
        return { action, reason: `systemone chose ${action}` };
      }
      const sector = chosen ? sectorChoices[chosen]?.sector : undefined;
      if (!sector || !isDurableSector(sector)) {
        throw new MemoryError("unknown_sector", chosen ?? "none");
      }
      if (confidence < minConfidence) {
        return {
          action: "defer",
          reason: `sector confidence ${confidence.toFixed(2)} is below ${minConfidence}`,
        };
      }

      return {
        action,
        sector,
        type: kindForSector(sector) ?? undefined,
        fileId: options.fileId
          ? options.fileId(input)
          : slugId(input.text.split(/\s+/).slice(0, 6).join(" ")),
        facts: options.facts ? options.facts(input) : [input.text],
        reason: `systemone chose ${sector} at confidence ${confidence.toFixed(2)}`,
      };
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
