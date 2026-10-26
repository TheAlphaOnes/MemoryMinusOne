import type { EmbeddingModel } from "../model.js";
import { embeddingModelId, embedQuery, embedValues } from "../model.js";
import { MemoryError } from "../errors.js";
import type { MemoryPort } from "../port/index.js";
import { combineScores, cosine, lexicalScore, lexicalTier, rankLexical, renderMarkdown, sessionSector, type Ranked } from "../utilities/index.js";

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

export function createSearch(port: MemoryPort, boundEmbedding?: EmbeddingModel) {
  return {
    async lexical(userId: string, query: string, options?: { limit?: number; includeUnreliable?: boolean }): Promise<SearchHit[]> {
      const ranked = rankLexical(query, await candidates(port, userId), options?.limit ?? 20);
      return filterUnreliable(ranked, options?.includeUnreliable ?? true).map((hit) => ({
        fileId: hit.fileId,
        section: hit.section,
        kind: hit.kind,
        reliable: hit.reliable,
        score: lexicalScore(hit.tier),
        lexical: lexicalScore(hit.tier),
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
      const stored = await port.listEmbeddings(userId, embeddingModelId(model));
      const byId = new Map(stored.map((row) => [row.fileId, row]));
      // A stored vector only describes the revision it was built from, so a
      // file that has been committed since has to be embedded again.
      const missing = files.filter((file) => byId.get(file.fileId)?.revisionKey !== file.key);
      if (missing.length > 0) {
        const embedded = await embedValues(
          model,
          missing.map((file) =>
            renderMarkdown({
              id: file.fileId,
              kind: file.kind,
              aliases: file.aliases,
              facts: file.factsText.split("\n").filter((line) => line.length > 0),
              links: [],
            }),
          ),
        );
        for (let index = 0; index < missing.length; index += 1) {
          const file = missing[index];
          const vector = embedded.vectors[index];
          if (!file || !vector) continue;
          const row = { fileId: file.fileId, modelId: embeddingModelId(model), revisionKey: file.key, vector };
          await port.upsertEmbedding(userId, row);
          byId.set(file.fileId, row);
        }
      }
      const queryVector = (await embedQuery(model, query)).vector;
      const hits: SearchHit[] = [];
      for (const file of files) {
        const vector = byId.get(file.fileId)?.vector;
        if (!vector) continue;
        const score = cosine(queryVector, vector);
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
        rankLexical(query, files, files.length).map((hit) => [hit.fileId, lexicalScore(hit.tier)] as const),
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
        const tier = lexicalTier(query, file);
        hits.push({
          fileId: file.fileId,
          section: file.section,
          kind: file.kind,
          reliable: file.reliable,
          score: combineScores(lexicalScore(tier), embeddingScore, weights),
          lexical,
          embedding: embeddingScore,
        });
      }
      hits.sort((a, b) => b.score - a.score);
      return hits.slice(0, options?.limit ?? 20);
    },
  };
}
