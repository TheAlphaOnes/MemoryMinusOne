import type { EmbeddingModel } from "../model.js";
import { embeddingModelId, embedQuery, embedValues } from "../model.js";
import { MemoryError } from "../errors.js";
import type { MemoryPort } from "../port/index.js";
import { combineScores, cosine, rankLexical, renderMarkdown, sessionSector, type Ranked } from "../utilities/index.js";

export type SearchHit = {
  fileId: string;
  section: string;
  kind: string;
  reliable: boolean;
  score: number;
  lexical?: number;
  embedding?: number;
};

async function candidates(port: MemoryPort, userId: string): Promise<Ranked[]> {
  const heads = await port.headFiles(userId);
  const sessions = await port.listSessions(userId);
  const durable: Ranked[] = heads
    .filter((file) => !file.removed)
    .map((file) => ({
      fileId: file.fileId,
      section: file.path,
      kind: file.kind,
      reliable: true,
      aliases: file.aliases,
      factsText: file.facts.join("\n"),
      at: file.committedAt,
      key: file.revisionId,
    }));
  const unreliable: Ranked[] = sessions.map((session) => ({
    fileId: session.sessionId,
    section: sessionSector,
    kind: "session",
    reliable: false,
    aliases: [],
    factsText: [...session.anchors, ...session.openLoops, ...session.identifiers, ...session.completed].join("\n"),
    at: session.writtenAt ?? session.openedAt,
    key: session.writtenAt ?? session.openedAt,
  }));
  return [...durable, ...unreliable];
}

function filterUnreliable<T extends { reliable: boolean }>(hits: T[], includeUnreliable: boolean): T[] {
  return includeUnreliable ? hits : hits.filter((hit) => hit.reliable);
}

/** How many files are embedded and stored together on a search that finds stale vectors. */
const embedChunk = 256;
/** How many stored vectors are read and scored at a time. */
const scanPage = 2000;

export type SearchOptions = {
  /**
   * The most characters of a file's markdown sent to the embedding model.
   * Embedding models have a fixed input window (often 512 to 8192 tokens) and
   * reject anything longer, so a long file is embedded by its head. Lexical
   * search still sees the whole file. Defaults to 5000, which stays under an
   * 8192-token window even for dense text (numbers, code, non-English).
   */
  embeddingMaxChars?: number;
};

export function createSearch(port: MemoryPort, boundEmbedding?: EmbeddingModel, searchOptions: SearchOptions = {}) {
  const maxChars = searchOptions.embeddingMaxChars ?? 5000;
  return {
    async lexical(userId: string, query: string, options?: { limit?: number; includeUnreliable?: boolean }): Promise<SearchHit[]> {
      const ranked = rankLexical(query, await candidates(port, userId), options?.limit ?? 20);
      return filterUnreliable(ranked, options?.includeUnreliable ?? true).map((hit) => ({
        fileId: hit.fileId,
        section: hit.section,
        kind: hit.kind,
        reliable: hit.reliable,
        score: hit.score,
        lexical: hit.score,
      }));
    },
    async embedding(
      userId: string,
      query: string,
      options?: { model?: EmbeddingModel; limit?: number; includeUnreliable?: boolean },
    ): Promise<SearchHit[]> {
      const model = options?.model ?? boundEmbedding;
      if (!model) throw new MemoryError("embedding_required");
      const files = filterUnreliable(await candidates(port, userId), options?.includeUnreliable ?? true);
      const modelId = embeddingModelId(model);
      // Freshness is decided from revision keys alone. Loading every vector
      // here ran a 99,053-memory user out of a 4 GB heap.
      const stored = new Map((await port.listEmbeddingKeys(userId, modelId)).map((row) => [row.fileId, row.revisionKey]));
      // A stored vector only describes the revision it was built from, so a
      // file that has been committed since has to be embedded again.
      const missing = files.filter((file) => stored.get(file.fileId) !== file.key);
      // Embedded and stored a chunk at a time: when a large backlog fails
      // part way, the chunks already stored are not embedded again.
      for (let start = 0; start < missing.length; start += embedChunk) {
        const chunk = missing.slice(start, start + embedChunk);
        const embedded = await embedValues(
          model,
          chunk.map((file) =>
            renderMarkdown({
              id: file.fileId,
              kind: file.kind,
              aliases: file.aliases,
              facts: file.factsText.split("\n").filter((line) => line.length > 0),
              links: [],
            }).slice(0, maxChars),
          ),
        );
        const rows = chunk.flatMap((file, index) => {
          const vector = embedded.vectors[index];
          return vector ? [{ fileId: file.fileId, modelId: embeddingModelId(model), revisionKey: file.key, vector }] : [];
        });
        await port.upsertEmbeddings(userId, rows);
        for (const row of rows) stored.set(row.fileId, row.revisionKey);
      }
      const queryVector = (await embedQuery(model, query.slice(0, maxChars))).vector;
      const current = new Map(files.map((file) => [file.fileId, file]));
      const hits: SearchHit[] = [];
      // Vectors are read a page at a time and dropped once scored, so memory
      // stays at one page however large the user's memory grows.
      for (let after: string | null = null; ; ) {
        const page = await port.scanEmbeddings(userId, modelId, after, scanPage);
        for (const row of page) {
          const file = current.get(row.fileId);
          // A vector for a removed file, or for an older revision, is skipped.
          if (!file || row.revisionKey !== file.key) continue;
          const score = cosine(queryVector, row.vector);
          if (score <= 0) continue;
          hits.push({
            fileId: file.fileId,
            section: file.section,
            kind: file.kind,
            reliable: file.reliable,
            score,
            embedding: score,
          });
        }
        if (page.length < scanPage) break;
        after = page[page.length - 1]!.fileId;
      }
      hits.sort((a, b) => {
        if (a.reliable !== b.reliable && a.score === b.score) return a.reliable ? -1 : 1;
        return b.score - a.score;
      });
      return hits.slice(0, options?.limit ?? 20);
    },
    async combined(
      userId: string,
      query: string,
      options?: {
        model?: EmbeddingModel;
        limit?: number;
        includeUnreliable?: boolean;
        weights?: { lexical: number; embedding: number };
      },
    ): Promise<SearchHit[]> {
      const model = options?.model ?? boundEmbedding;
      if (!model) throw new MemoryError("embedding_required");
      const weights = options?.weights ?? { lexical: 0.5, embedding: 0.5 };
      const files = filterUnreliable(await candidates(port, userId), options?.includeUnreliable ?? true);
      const lexicalHits = new Map(
        rankLexical(query, files, files.length).map((hit) => [hit.fileId, hit.score] as const),
      );
      const embeddingHits = new Map(
        (await this.embedding(userId, query, { model, limit: files.length, includeUnreliable: options?.includeUnreliable })).map(
          (hit) => [hit.fileId, hit.embedding ?? 0] as const,
        ),
      );
      const hits: SearchHit[] = [];
      for (const file of files) {
        const lexical = lexicalHits.get(file.fileId) ?? 0;
        const embeddingScore = embeddingHits.get(file.fileId) ?? 0;
        if (lexical === 0 && embeddingScore === 0) continue;
        hits.push({
          fileId: file.fileId,
          section: file.section,
          kind: file.kind,
          reliable: file.reliable,
          score: combineScores(lexical, embeddingScore, weights),
          lexical,
          embedding: embeddingScore,
        });
      }
      hits.sort((a, b) => b.score - a.score);
      return hits.slice(0, options?.limit ?? 20);
    },
  };
}
