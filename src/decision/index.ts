import { z } from "zod";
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
  parseTicket,
  slugId,
  type DurableSector,
} from "../utilities/index.js";

export type DecisionInput = {
  userId: string;
  source: "turn" | "session" | "developer";
  text: string;
  sessionId?: string;
  occurredAt?: string;
};

export type DecisionAction = "store" | "drop" | "correct" | "defer";

/**
 * What a plugin returns and what a caller may pass to apply. It is checked at
 * runtime by parseTicket, because a plugin's types are not trusted: a model
 * can return anything.
 */
export type DecisionTicket = {
  action: DecisionAction;
  sector?: string;
  title?: string;
  fileId?: string;
  facts?: readonly string[];
  aliases?: readonly string[];
  links?: readonly string[];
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
          "Keys: action, sector, title, fileId, facts, aliases, links, supersedes, reason.",
          "action is store, drop, correct, or defer. reason is required.",
          `Durable sectors: ${sectors}.`,
          "Do not use sector sessions/. The attached session is not a fact.",
          `Session: ${JSON.stringify(ctx.session)}`,
          `Text: ${input.text}`,
        ].join("\n"),
        "invalid_ticket",
      );
      return parseTicket(raw);
    },
  };
}

/** The decision model this library is tuned against, served by Ollama. */
export const layaDecisionModel = "laya:421m-typed-decisions-mlx-fp16";

/**
 * A decision model answers choice, yes/no, and scoring questions. It has no
 * decoder, so it cannot write facts: it routes, and the caller supplies the
 * text. Ollama serves the API locally (https://docs.ollama.com/api/systemone),
 * and hosted services serve the same request shape: Sarvam's Decisions API
 * runs Sarvam Prism at https://api.sarvam.ai/v2/systemone.
 */
export type SystemOneDecisionOptions = {
  /** The decision model. Defaults to laya, `laya:421m-typed-decisions-mlx-fp16`. */
  model?: string;
  /** Defaults to the local Ollama server, `http://127.0.0.1:11434`. The plugin posts to `<baseUrl>/v1/systemone`. */
  baseUrl?: string;
  /**
   * The full address to post to, for a hosted service whose path is not
   * `/v1/systemone`, such as `https://api.sarvam.ai/v2/systemone`. Overrides
   * baseUrl.
   */
  endpoint?: string;
  /** Sent as `Authorization: Bearer <apiKey>`. A local Ollama server needs none. */
  apiKey?: string;
  /** Below this sector confidence the plugin defers rather than guesses. Defaults to 0.25. */
  minConfidence?: number;
  /** How to name the file. Defaults to a slug of the first few words. */
  fileId?: (input: DecisionInput) => string;
  /** What to store. Defaults to the input text as a single fact. */
  facts?: (input: DecisionInput) => string[];
  /**
   * The file a correction replaces. A decision model can say "this corrects
   * something" but cannot name what, so without this a correction has no
   * target.
   */
  supersedes?: (input: DecisionInput) => string | undefined;
  /**
   * What to do with a correction that has no target. `defer` (the default)
   * waits for a caller who can name one; `store` files it as new memory.
   */
  correctionWithoutTarget?: "defer" | "store";
  /**
   * The sectors laya may choose from. Defaults to every durable sector except
   * the timeline ones: offered those, laya files any statement with a time
   * word ("tonight", "in March") as a timeline event instead of filing it with
   * its subject. Timeline files are built by dream rollups. Pass them here to
   * route dated events directly.
   */
  sectors?: readonly DurableSector[];
  /** The fetch to call the server with. Defaults to the global fetch. */
  fetch?: typeof fetch;
  /**
   * How many times to retry a rate limit (429) or a server error (5xx) before
   * giving up. Hosted services rate-limit bursts; a local server never does.
   * Defaults to 4. Each wait doubles from retryDelayMs, or follows the
   * server's Retry-After.
   */
  retries?: number;
  /** The first wait before a retry, in milliseconds. Defaults to 500. */
  retryDelayMs?: number;
};

/** What systemOneDecisionPlugin offers laya when the caller does not choose. */
export const routedSectors: readonly DurableSector[] = (Object.keys(durableSectors) as DurableSector[]).filter(
  (sector) => !sector.startsWith("timeline/"),
);

/**
 * The option names are what the model reads, so they are plain words. Paths
 * like `knowledge/preferences/` scored far worse in testing.
 */
const sectorChoices = {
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
} as const satisfies Record<string, { sector: DurableSector; description: string }>;

type SectorChoice = keyof typeof sectorChoices;

const actionDescriptions = {
  store: "Keep it as a new durable memory",
  correct: "Replace an existing memory",
  drop: "Discard it, not worth keeping",
  defer: "Not sure yet",
};

const answerSchema = z.object({
  answers: z.object({
    action: z.object({ choice: z.enum(["store", "correct", "drop", "defer"]) }),
    sector: z.object({ choice: z.string(), confidence: z.number().min(0).max(1).optional() }),
  }),
});

export function systemOneDecisionPlugin(options: SystemOneDecisionOptions = {}): DecisionPlugin {
  const model = options.model ?? layaDecisionModel;
  const endpoint = options.endpoint ?? `${(options.baseUrl ?? "http://127.0.0.1:11434").replace(/\/+$/, "")}/v1/systemone`;
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (options.apiKey) headers.authorization = `Bearer ${options.apiKey}`;
  const minConfidence = options.minConfidence ?? 0.25;
  const send = options.fetch ?? fetch;
  const retries = options.retries ?? 4;
  const retryDelayMs = options.retryDelayMs ?? 500;
  const offered = new Set<DurableSector>(options.sectors ?? routedSectors);
  for (const sector of offered) if (!isDurableSector(sector)) throw new MemoryError("unknown_sector", sector);
  if (offered.size === 0) throw new MemoryError("unknown_sector", "no sectors to choose from");
  const choices = (Object.keys(sectorChoices) as SectorChoice[]).filter((name) => offered.has(sectorChoices[name].sector));
  const sectorCriteria = Object.fromEntries(choices.map((name) => [name, sectorChoices[name].description]));

  return {
    async decide(input) {
      const request = JSON.stringify({
        model,
        state: input.text,
        questions: {
          action: { type: "choice", instructions: "What should happen to this statement?", criteria: actionDescriptions },
          sector: { type: "choice", instructions: "Where should this be filed?", criteria: sectorCriteria },
        },
      });
      let response: Response;
      for (let attempt = 0; ; attempt += 1) {
        try {
          response = await send(endpoint, { method: "POST", headers, body: request });
        } catch (error) {
          // The server being down is not a malformed ticket. It is reported as
          // the transport failure it is, with the address that was tried.
          throw new Error(`systemone request to ${endpoint} failed`, { cause: error });
        }
        const busy = response.status === 429 || response.status >= 500;
        if (!busy || attempt >= retries) break;
        const after = Number(response.headers.get("retry-after"));
        await new Promise((resolve) => setTimeout(resolve, after > 0 ? after * 1000 : retryDelayMs * 2 ** attempt));
      }
      if (!response.ok) {
        const detail = (await response.text().catch(() => "")).slice(0, 200);
        throw new Error(`systemone at ${endpoint} returned ${response.status}${detail ? `: ${detail}` : ""}`);
      }

      const parsed = answerSchema.safeParse(await response.json().catch(() => null));
      if (!parsed.success) throw new MemoryError("invalid_ticket", "systemone returned an answer of the wrong shape");
      const { action, sector: sectorAnswer } = parsed.data.answers;
      const confidence = sectorAnswer.confidence ?? 0;

      if (action.choice === "drop" || action.choice === "defer") {
        return { action: action.choice, reason: `systemone chose ${action.choice}` };
      }
      if (!choices.includes(sectorAnswer.choice as SectorChoice)) throw new MemoryError("unknown_sector", sectorAnswer.choice);
      const sector = sectorChoices[sectorAnswer.choice as SectorChoice].sector;
      if (confidence < minConfidence) {
        return { action: "defer", reason: `sector confidence ${confidence.toFixed(2)} is below ${minConfidence}` };
      }

      const fileId = options.fileId ? options.fileId(input) : slugId(input.text.split(/\s+/).slice(0, 6).join(" "));
      const body = {
        sector,
        facts: options.facts ? options.facts(input) : [input.text],
        reason: `systemone chose ${action.choice} into ${sector} at confidence ${confidence.toFixed(2)}`,
      };
      if (action.choice === "store") return { action: "store", fileId, ...body };

      const target = options.supersedes?.(input);
      if (target) return { action: "correct", supersedes: target, ...body };
      if (options.correctionWithoutTarget === "store") {
        return { action: "store", fileId, ...body, reason: `${body.reason}; correction with no target stored as new` };
      }
      return { action: "defer", reason: "systemone chose correct, but no file to correct was given" };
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

export function createDecision(port: MemoryPort, versioning: Versioning, fallback?: DecisionPlugin) {
  return {
    async decide(userId: string, input: Omit<DecisionInput, "userId">, options?: { model?: LanguageModel; plugin?: DecisionPlugin }) {
      const plugin = options?.plugin ?? fallback;
      if (!plugin) throw new MemoryError("plugin_required");
      const session = input.sessionId ? await port.readSession(userId, input.sessionId) : null;
      const returned = await plugin.decide({ ...input, userId }, { model: options?.model, session: directive(session) });
      return parseTicket(returned) satisfies DecisionTicket;
    },
    async apply(userId: string, input: DecisionTicket): Promise<{ commitId: string | null; parentId?: string | null }> {
      const ticket = parseTicket(input);
      if (ticket.action === "drop" || ticket.action === "defer") {
        await port.insertDecision({
          userId,
          action: ticket.action,
          reason: ticket.reason,
          ticket,
          commitId: null,
          createdAt: new Date().toISOString(),
        });
        return { commitId: null };
      }
      if (normalizeSector(ticket.sector ?? "") === "sessions/") {
        throw new MemoryError("invalid_ticket");
      }
      const links = ticket.links ?? [];
      if (ticket.action === "store") {
        if (!ticket.sector) throw new MemoryError("unknown_sector");
        const sector = normalizeSector(ticket.sector);
        if (!isDurableSector(sector)) throw new MemoryError("unknown_sector");
        const kind = kindForSector(sector);
        if (!kind) throw new MemoryError("unknown_sector");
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
          decision: { action: ticket.action, reason: ticket.reason, ticket: { ...ticket, fileId }, createdAt: new Date().toISOString() },
        });
        return written;
      }
      const current = await port.headFile(userId, ticket.supersedes);
      if (!current || current.removed) throw new MemoryError("unknown_file");
      const sector = ticket.sector ? normalizeSector(ticket.sector) : current.path;
      if (!isDurableSector(sector)) throw new MemoryError("unknown_sector");
      const kind = kindForSector(sector);
      if (!kind) throw new MemoryError("unknown_sector");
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
        decision: { action: ticket.action, reason: ticket.reason, ticket, createdAt: new Date().toISOString() },
      });
      return written;
    },
  };
}
