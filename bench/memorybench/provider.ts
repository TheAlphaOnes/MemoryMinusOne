import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { MemoryError, createMemory, ensureMemoryTables } from "../../src/index.ts";
import type { EmbeddingModel } from "../../src/model.ts";
import { embeddingModel as defaultEmbedding } from "../models.ts";

/**
 * Memory Minus One as a MemoryBench provider.
 *
 * MemoryBench (supermemoryai/memorybench) runs one pipeline against every
 * memory system: ingest sessions, index, search, answer, evaluate. This file
 * implements its Provider interface, so `bun run src/index.ts run -p mmo -b
 * locomo` works in a MemoryBench checkout. The interface is declared here
 * rather than imported so the file also compiles inside this repository.
 *
 * Ingestion is one durable file per conversation turn, stored under
 * knowledge/facts/ with the dataset's dialog id as the file id. That keeps the
 * evidence ids in LoCoMo addressable, which is what makes retrieval scorable
 * without a judge.
 */

export type Channel = "lexical" | "embedding" | "combined";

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
};
export type IngestResult = { documentIds: string[]; taskIds?: string[] };
export type IndexingProgress = { completedIds: string[]; failedIds: string[]; total: number };

export type MmoProviderConfig = {
  channel?: Channel;
  embedding?: EmbeddingModel;
  weights?: { lexical: number; embedding: number };
};

export type MmoSearchHit = {
  id: string;
  fileId: string;
  section: string;
  kind: string;
  score: number;
  lexical?: number;
  embedding?: number;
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
  private memory: Memory | null = null;
  private handles = new Map<string, Promise<User>>();
  private channel: Channel = "combined";
  private embedding: EmbeddingModel = defaultEmbedding;
  private weights: { lexical: number; embedding: number } | undefined;

  async initialize(config: MmoProviderConfig & { apiKey?: string; baseUrl?: string }): Promise<void> {
    this.channel = config.channel ?? "combined";
    this.embedding = config.embedding ?? defaultEmbedding;
    this.weights = config.weights;

    const client = new PGlite();
    this.client = client;
    const db = drizzle(client) as never;
    await ensureMemoryTables(db);
    this.memory = createMemory({ db, models: { embedding: this.embedding } });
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

    for (const session of sessions) {
      for (const [index, message] of session.messages.entries()) {
        const text = message.content.trim();
        if (text.length === 0) continue;

        const diaId = message.diaId ?? `${session.sessionId}#${index}`;
        const fileId = toFileId(diaId);
        const fact = message.speaker ? `${message.speaker}: ${text}` : text;

        try {
          await user.decisions.apply({
            action: "store",
            sector: "knowledge/facts/",
            fileId,
            facts: [fact],
            reason: `ingested ${session.sessionId}`,
          });
        } catch (error) {
          // Resuming a run re-sends sessions the checkpoint did not record; the
          // turn is already stored, so it is not an error.
          if (!(error instanceof MemoryError) || error.code !== "file_exists") throw error;
        }

        documentIds.push(fileId);
      }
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
          : await user.search.combined(query, { limit, weights: this.weights });

    return hits.map((hit) => ({
      id: hit.fileId,
      fileId: hit.fileId,
      section: hit.section,
      kind: hit.kind,
      score: hit.score,
      lexical: hit.lexical,
      embedding: hit.embedding,
    }));
  }

  async clear(containerTag: string): Promise<void> {
    if (!this.client) return;
    this.handles.delete(containerTag);
    for (const table of ["mmo_decision", "mmo_embedding", "mmo_profile", "mmo_todo", "mmo_session_recap", "mmo_head", "mmo_file_revision", "mmo_commit"]) {
      await this.client.query(`delete from ${table} where user_id = $1`, [containerTag]);
    }
    await this.client.query("delete from mmo_user where id = $1", [containerTag]);
  }

  async close(): Promise<void> {
    this.handles.clear();
    this.memory = null;
    const client = this.client;
    this.client = null;
    if (client) await client.close();
  }
}

export default MmoProvider;
