import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { drizzle as drizzlePostgres } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { MemoryError, createMemory, ensureMemoryTables, systemOneDecisionPlugin } from "../../src/index.ts";
import type { EmbeddingModel } from "../../src/model.ts";
import { decisionModel, embeddingModel as defaultEmbedding, systemOneBaseUrl } from "../models.ts";
import { SARVAM_BASE, sarvamKey } from "../sarvam.ts";

/**
 * Memory Minus One as a MemoryBench provider.
 *
 * MemoryBench (supermemoryai/memorybench) runs one pipeline against every
 * memory system: ingest sessions, index, search, answer, evaluate. This file
 * implements its Provider interface, so `bun run src/index.ts run -p mmo -b
 * locomo` works in a MemoryBench checkout. The interface is declared here
 * rather than imported so the file also compiles inside this repository.
 *
 * Ingestion is one durable file per conversation turn, with the dataset's
 * dialog id as the file id. That keeps the evidence ids in LoCoMo addressable,
 * which is what makes retrieval scorable without a judge. The default mode
 * stores every turn under knowledge/facts/; the laya mode routes each turn
 * through the library's decision model instead.
 */

export type Channel = "lexical" | "embedding" | "combined";

/** "combined:0.3" is combined search with lexical weight 0.3 and embedding weight 0.7. */
export function parseChannel(name: string): { channel: Channel; weights?: { lexical: number; embedding: number } } {
  const [base, weight] = name.split(":");
  if (base !== "lexical" && base !== "embedding" && base !== "combined") throw new Error(`unknown channel ${name}`);
  if (weight === undefined) return { channel: base };
  const lexical = Number(weight);
  if (base !== "combined" || !(lexical >= 0 && lexical <= 1)) throw new Error(`bad channel ${name}`);
  return { channel: base, weights: { lexical, embedding: 1 - lexical } };
}

export type UnifiedMessage = {
  role: "user" | "assistant";
  content: string;
  speaker?: string;
  /** LoCoMo dialog id, for example D1:3. Carried through so evidence stays addressable. */
  diaId?: string;
};

export type UnifiedSession = {
  sessionId: string;
  messages: UnifiedMessage[];
  metadata?: Record<string, unknown>;
};

export type IngestOptions = { containerTag: string; metadata?: Record<string, unknown> };
export type SearchOptions = {
  containerTag: string;
  limit?: number;
  threshold?: number;
  /** Overrides the configured channel for one query, so a run can compare all three. */
  channel?: Channel;
  /** Overrides the combined weights for one query. */
  weights?: { lexical: number; embedding: number };
};
export type IngestResult = { documentIds: string[]; taskIds?: string[] };
export type IndexingProgress = { completedIds: string[]; failedIds: string[]; total: number };

export type MmoProviderConfig = {
  channel?: Channel;
  embedding?: EmbeddingModel;
  weights?: { lexical: number; embedding: number };
  /**
   * raw stores every turn under knowledge/facts/; laya routes it through the
   * local decision model; prism through Sarvam Prism, the hosted one.
   */
  ingest?: "raw" | "laya" | "prism";
  /** Prefix each stored turn with its session date. */
  dated?: boolean;
  decision?: { model?: string; baseUrl?: string; minConfidence?: number };
};

export type MmoSearchHit = {
  id: string;
  fileId: string;
  section: string;
  kind: string;
  score: number;
  lexical?: number;
  embedding?: number;
  /** The memory's text, for a harness that hands hits straight to the answering model. */
  content: string;
};

type Memory = ReturnType<typeof createMemory>;
type User = Awaited<ReturnType<Memory["for"]>>;

/** D1:3 becomes d1-3, which is a legal file id and still reads as the dialog id. */
export function toFileId(diaId: string): string {
  return diaId
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export class MmoProvider {
  name = "mmo";
  concurrency = { default: 1, ingest: 1, search: 4 };

  private client: PGlite | null = null;
  private sql: ReturnType<typeof postgres> | null = null;
  private memory: Memory | null = null;
  private handles = new Map<string, Promise<User>>();
  private channel: Channel = "combined";
  private embedding: EmbeddingModel | null = null;
  private weights: { lexical: number; embedding: number } | undefined;
  private ingestMode: "raw" | "laya" | "prism" = "raw";
  /** Prefix each stored turn with its session date, as an application that keeps dates would. */
  private dated = false;
  private decision = { model: decisionModel, baseUrl: systemOneBaseUrl, minConfidence: 0 };

  async initialize(config: MmoProviderConfig & { apiKey?: string; baseUrl?: string }): Promise<void> {
    this.channel = config.channel ?? "combined";
    this.embedding = config.embedding ?? defaultEmbedding();
    this.weights = config.weights;
    this.ingestMode = config.ingest ?? "raw";
    this.dated = config.dated ?? false;
    this.decision = {
      model: config.decision?.model ?? decisionModel,
      baseUrl: config.decision?.baseUrl ?? systemOneBaseUrl,
      minConfidence: config.decision?.minConfidence ?? 0,
    };

    // MMO_PGLITE_DIR keeps the database on disk so an interrupted run resumes
    // without re-ingesting and re-embedding. Unset, the provider is ephemeral,
    // which is what a fresh MemoryBench run wants.
    // MMO_DATABASE_URL runs against a real Postgres, the way a deployment would.
    let db: never;
    if (process.env.MMO_DATABASE_URL) {
      this.sql = postgres(process.env.MMO_DATABASE_URL, { max: 10, onnotice: () => {} });
      db = drizzlePostgres(this.sql) as never;
    } else {
      const client = process.env.MMO_PGLITE_DIR ? new PGlite(process.env.MMO_PGLITE_DIR) : new PGlite();
      this.client = client;
      db = drizzle(client) as never;
    }
    await ensureMemoryTables(db);
    this.memory = createMemory({ db, models: { embedding: this.embedding } });
  }

  /** How many memories a container holds, so a chunked ingest can resume where it stopped. */
  async count(containerTag: string): Promise<number> {
    const user = await this.user(containerTag);
    return (await user.files.list("knowledge/facts")).filter((entry) => entry.type === "file").length;
  }

  /** Whether this container has been ingested already, so a resumed run can skip it. */
  async has(containerTag: string): Promise<boolean> {
    const user = await this.user(containerTag);
    // list() always returns the sector directories, so only files count.
    const entries = await user.files.list();
    return entries.some((entry) => entry.type === "file");
  }

  private async user(containerTag: string): Promise<User> {
    if (!this.memory) throw new Error("MmoProvider is not initialized");
    const cached = this.handles.get(containerTag);
    if (cached) return cached;

    const memory = this.memory;
    const handle = (async () => {
      try {
        await memory.users.create({ id: containerTag, name: containerTag, timezone: "UTC", email: null });
      } catch (error) {
        // A resumed run finds the user already there, which is not a failure.
        if (!(error instanceof MemoryError) || error.code !== "user_exists") throw error;
      }
      return memory.for(containerTag);
    })();

    this.handles.set(containerTag, handle);
    return handle;
  }

  async ingest(sessions: UnifiedSession[], options: IngestOptions): Promise<IngestResult> {
    const user = await this.user(options.containerTag);
    const documentIds: string[] = [];
    let dropped = 0;

    for (const session of sessions) {
      for (const [index, message] of session.messages.entries()) {
        const text = message.content.trim();
        if (text.length === 0) continue;

        const diaId = message.diaId ?? `${session.sessionId}#${index}`;
        const fileId = toFileId(diaId);
        const said = message.speaker ? `${message.speaker}: ${text}` : text;
        const date = typeof session.metadata?.date === "string" ? session.metadata.date : undefined;
        const fact = this.dated && date ? `[${date}] ${said}` : said;

        try {
          if (this.ingestMode === "laya" || this.ingestMode === "prism") {
            // The library's real write path: the decision model picks the action
            // and the sector, then the ticket is applied. The file id stays the
            // dialog id so the evidence remains addressable.
            const hosted = this.ingestMode === "prism";
            const plugin = systemOneDecisionPlugin({
              model: hosted ? "sarvam-prism" : this.decision.model,
              baseUrl: this.decision.baseUrl,
              ...(hosted ? { endpoint: `${SARVAM_BASE}/v2/systemone`, apiKey: sarvamKey() } : {}),
              minConfidence: this.decision.minConfidence,
              fileId: () => fileId,
              facts: () => [fact],
              // Nothing exists yet to correct, so a correction is a store here.
              correctionWithoutTarget: "store",
            });
            const ticket = await user.decisions.decide(
              { source: "turn", text: fact, sessionId: session.sessionId },
              { plugin },
            );
            if (ticket.action === "drop" || ticket.action === "defer") {
              dropped += 1;
              continue;
            }
            await user.decisions.apply(ticket);
          } else {
            await user.decisions.apply({
              action: "store",
              sector: "knowledge/facts/",
              fileId,
              facts: [fact],
              reason: `ingested ${session.sessionId}`,
            });
          }
        } catch (error) {
          // Resuming a run re-sends sessions the checkpoint did not record; the
          // turn is already stored, so it is not an error.
          if (!(error instanceof MemoryError) || error.code !== "file_exists") throw error;
        }

        documentIds.push(fileId);
      }
    }

    if (this.ingestMode !== "raw") {
      console.log(`${this.ingestMode} stored ${documentIds.length}, dropped ${dropped} in ${options.containerTag}`);
    }

    return { documentIds };
  }

  async awaitIndexing(
    result: IngestResult,
    _containerTag: string,
    onProgress?: (progress: IndexingProgress) => void,
  ): Promise<void> {
    // Embeddings are built lazily on the first search and cached per revision,
    // so there is no separate indexing step to wait for.
    onProgress?.({
      completedIds: result.documentIds,
      failedIds: [],
      total: result.documentIds.length,
    });
  }

  async search(query: string, options: SearchOptions): Promise<MmoSearchHit[]> {
    const user = await this.user(options.containerTag);
    const limit = options.limit ?? 30;
    const channel = options.channel ?? this.channel;

    const hits =
      channel === "lexical"
        ? await user.search.lexical(query, { limit })
        : channel === "embedding"
          ? await user.search.embedding(query, { limit })
          : await user.search.combined(query, { limit, weights: options.weights ?? this.weights });

    return Promise.all(
      hits.map(async (hit) => ({
        id: hit.fileId,
        fileId: hit.fileId,
        section: hit.section,
        kind: hit.kind,
        score: hit.score,
        lexical: hit.lexical,
        embedding: hit.embedding,
        content: (await user.files.read(hit.fileId)).facts.join(" "),
      })),
    );
  }

  async clear(containerTag: string): Promise<void> {
    if (!this.memory) return;
    this.handles.delete(containerTag);
    try {
      await this.memory.users.delete(containerTag);
    } catch (error) {
      if (!(error instanceof MemoryError) || error.code !== "unknown_user") throw error;
    }
  }

  async close(): Promise<void> {
    this.handles.clear();
    this.memory = null;
    const client = this.client;
    this.client = null;
    if (client) await client.close();
    const sql = this.sql;
    this.sql = null;
    if (sql) await sql.end();
  }
}

export default MmoProvider;
