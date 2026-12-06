import type { MemoryDatabase } from "./adapter/index.js";
import { createPort } from "./adapter/index.js";
import { createContext } from "./context/index.js";
import { createDecision, type DecisionPlugin, type DecisionTicket } from "./decision/index.js";
import { createDream, type DreamMode } from "./dream/index.js";
import { createFiles } from "./files/index.js";
import type { EmbeddingModel, LanguageModel } from "./model.js";
import { createProfile } from "./profile/index.js";
import { createSearch, type SearchOptions } from "./search/index.js";
import { createSessions, type ChatMessage } from "./sessions/index.js";
import { createTodos } from "./todos/index.js";
import { createTools } from "./tools/index.js";
import { createUsers } from "./users/index.js";
import { createVersioning } from "./versioning/index.js";
import { screenText } from "./utilities/index.js";

export function createMemory(options: {
  db: MemoryDatabase;
  decision?: DecisionPlugin;
  models?: { language?: LanguageModel; embedding?: EmbeddingModel };
  /** Search settings. See SearchOptions. */
  search?: SearchOptions;
}) {
  const port = createPort(options.db);
  const users = createUsers(port);
  const versioning = createVersioning(port);
  const files = createFiles(port);
  const search = createSearch(port, options.models?.embedding, options.search);
  const decision = createDecision(port, versioning, options.decision);
  const sessions = createSessions(port);
  const todos = createTodos(port);
  const profile = createProfile(port);
  const dream = createDream(port, versioning, profile);
  const context = createContext({ profile, todos, sessions });
  const language = options.models?.language;

  return {
    users,
    async for(userId: string) {
      await users.get(userId);
      return {
        files: {
          list: (path?: string) => files.list(userId, path),
          read: (id: string) => files.read(userId, id),
        },
        history: {
          log: () => versioning.log(userId),
          show: (commit: string, fileId?: string) => versioning.show(userId, commit, fileId),
          diff: (commit: string) => versioning.diff(userId, commit),
        },
        search: {
          lexical: (query: string, opts?: { limit?: number; includeUnreliable?: boolean }) =>
            search.lexical(userId, query, opts),
          embedding: (query: string, opts?: { model?: EmbeddingModel; limit?: number; includeUnreliable?: boolean }) =>
            search.embedding(userId, query, opts),
          combined: (
            query: string,
            opts?: {
              model?: EmbeddingModel;
              limit?: number;
              includeUnreliable?: boolean;
              weights?: { lexical: number; embedding: number };
            },
          ) => search.combined(userId, query, opts),
        },
        decisions: {
          /** Free and synchronous: whether the text holds anything worth sending to decide. */
          screen: (text: string) => screenText(text),
          decide: (
            input: { source: "turn" | "session" | "developer"; text: string; sessionId?: string; occurredAt?: string },
            call?: { model?: LanguageModel; plugin?: DecisionPlugin },
          ) => decision.decide(userId, input, { model: call?.model ?? language, plugin: call?.plugin }),
          apply: (ticket: DecisionTicket) => decision.apply(userId, ticket),
        },
        dream: (input: { mode: DreamMode; model?: LanguageModel; refreshProfile?: boolean }) =>
          dream.run(userId, { ...input, model: input.model ?? language }),
        sessions: {
          compact: (input: {
            sessionId: string;
            messages: ChatMessage[];
            model?: LanguageModel;
            /** The first message the recap covers. Defaults to the first message with an id. */
            fromMessageId?: string;
            /** The last message the recap covers. Defaults to the last message with an id. */
            toMessageId?: string;
            /** When the chat began, as an ISO time. Defaults to this compaction, and is kept by later ones. */
            startedAt?: string;
          }) =>
            sessions.compact(userId, { ...input, model: input.model ?? language }),
          /** The recap: the gist of one chat. */
          read: (sessionId: string) => sessions.read(userId, sessionId),
          /** Past chats, newest first, with when each began and what it hung on. */
          list: () => sessions.list(userId),
          /** The chat itself, a page at a time (default 50 messages, at most 200). */
          transcript: (sessionId: string, options?: { offset?: number; limit?: number }) =>
            sessions.transcript(userId, sessionId, options),
        },
        profile: {
          get: () => profile.get(userId),
          setIdentity: (input: { name: string | null; timezone: string | null; email: string | null }) =>
            profile.setIdentity(userId, input),
          refresh: (input?: { model?: LanguageModel }) => profile.refresh(userId, { model: input?.model ?? language }),
        },
        todos: {
          list: () => todos.list(userId),
          read: (id: string) => todos.read(userId, id),
          add: (input: { title: string; body?: string; owner: string }) => todos.add(userId, input),
          complete: (id: string) => todos.complete(userId, id),
        },
        context: {
          assemble: (input: { sessionId: string }) => context.assemble(userId, input.sessionId),
        },
        tools: () =>
          createTools({ userId, files, search, versioning, todos, sessions, hasEmbedding: options.models?.embedding !== undefined }),
      };
    },
  };
}
