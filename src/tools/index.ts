import { tool, type Tool } from "ai";
import { z } from "zod";
import { isMemoryError, type MemoryCode } from "../errors.js";
import type { createFiles } from "../files/index.js";
import type { createSearch } from "../search/index.js";
import type { createSessions } from "../sessions/index.js";
import type { createTodos } from "../todos/index.js";
import type { createVersioning } from "../versioning/index.js";

/** A tool answers with its result, or with the error code a read refused with. */
type ReadTool<Input, Output> = Tool<Input, Output | { error: MemoryCode }>;

type Result<F extends (...args: never[]) => unknown> = Awaited<ReturnType<F>>;
type Files = ReturnType<typeof createFiles>;
type Search = ReturnType<typeof createSearch>;
type Versioning = ReturnType<typeof createVersioning>;
type Todos = ReturnType<typeof createTodos>;
type Sessions = ReturnType<typeof createSessions>;

/** The read-only tools mounted for one user. None of them can write. */
export type MemoryTools = {
  list: ReadTool<{ path?: string }, Result<Files["list"]>>;
  read: ReadTool<{ id: string }, Result<Files["read"]>>;
  grep: ReadTool<{ query: string; limit?: number }, TextHit[]>;
  /**
   * Combined keyword and embedding search. Present only when the memory was
   * created with an embedding model, so the list never offers a tool that
   * cannot run.
   */
  search?: ReadTool<{ query: string; limit?: number }, TextHit[]>;
  log: ReadTool<{ limit?: number }, Result<Versioning["log"]>>;
  show: ReadTool<{ commit: string; fileId?: string }, Result<Versioning["show"]>>;
  diff: ReadTool<{ commit: string }, Result<Versioning["diff"]>>;
  todo_list: ReadTool<Record<string, never>, Result<Todos["list"]>>;
  todo_read: ReadTool<{ id: string }, Result<Todos["read"]>>;
  sessions: ReadTool<
    { id?: string; detail?: "gist" | "full"; offset?: number; limit?: number },
    Result<Sessions["list"]> | Result<Sessions["read"]> | Result<Sessions["transcript"]>
  >;
};

/** A search hit with the start of the file's text, so the model can judge it without a read per hit. */
export type TextHit = Result<Search["lexical"]>[number] & { text: string };

/** How much of a file's text a search hit carries. A read returns the whole file. */
const snippetChars = 400;

async function withText(files: Files, userId: string, hits: Result<Search["lexical"]>): Promise<TextHit[]> {
  return Promise.all(
    hits.map(async (hit) => {
      const file = await files.read(userId, hit.fileId);
      const text = file.facts.join(" ");
      return { ...hit, text: text.length > snippetChars ? `${text.slice(0, snippetChars)}…` : text };
    }),
  );
}

function caught(error: unknown): { error: MemoryCode } {
  if (isMemoryError(error)) return { error: error.code };
  throw error;
}

export function createTools(input: {
  userId: string;
  files: ReturnType<typeof createFiles>;
  search: ReturnType<typeof createSearch>;
  versioning: ReturnType<typeof createVersioning>;
  todos: ReturnType<typeof createTodos>;
  sessions: ReturnType<typeof createSessions>;
  /** Whether createMemory was given an embedding model, which the search tool needs. */
  hasEmbedding: boolean;
}): MemoryTools {
  const { userId, files, search, versioning, todos, sessions } = input;
  const tools: MemoryTools = {
    list: tool({
      description: "List a directory in this user's memory tree. Read only.",
      inputSchema: z.object({ path: z.string().optional() }),
      execute: async ({ path }) => {
        try {
          return await files.list(userId, path);
        } catch (error) {
          return caught(error);
        }
      },
    }),
    read: tool({
      description: "Read one memory file as markdown. Read only.",
      inputSchema: z.object({ id: z.string() }),
      execute: async ({ id }) => {
        try {
          return await files.read(userId, id);
        } catch (error) {
          return caught(error);
        }
      },
    }),
    grep: tool({
      description:
        "Keyword search over this user's files. Each hit has the file id, section, whether it is reliable, and the start of its text; read a file for all of it. Read only.",
      inputSchema: z.object({ query: z.string(), limit: z.number().optional() }),
      execute: async ({ query, limit }) => {
        try {
          return await withText(files, userId, await search.lexical(userId, query, { limit }));
        } catch (error) {
          return caught(error);
        }
      },
    }),
    log: tool({
      description: "Commit history for this user. Read only.",
      inputSchema: z.object({ limit: z.number().optional() }),
      execute: async ({ limit }) => {
        try {
          const commits = await versioning.log(userId);
          return limit === undefined ? commits : commits.slice(0, limit);
        } catch (error) {
          return caught(error);
        }
      },
    }),
    show: tool({
      description: "A file or a commit as of that commit. Read only.",
      inputSchema: z.object({ commit: z.string(), fileId: z.string().optional() }),
      execute: async ({ commit, fileId }) => {
        try {
          return await versioning.show(userId, commit, fileId);
        } catch (error) {
          return caught(error);
        }
      },
    }),
    diff: tool({
      description: "What one commit changed. Read only.",
      inputSchema: z.object({ commit: z.string() }),
      execute: async ({ commit }) => {
        try {
          return await versioning.diff(userId, commit);
        } catch (error) {
          return caught(error);
        }
      },
    }),
    todo_list: tool({
      description: "Todo index: id, owner, title, status. No bodies. Read only.",
      inputSchema: z.object({}),
      execute: async () => {
        try {
          return await todos.list(userId);
        } catch (error) {
          return caught(error);
        }
      },
    }),
    todo_read: tool({
      description: "The body of one todo. Read only.",
      inputSchema: z.object({ id: z.string() }),
      execute: async ({ id }) => {
        try {
          return await todos.read(userId, id);
        } catch (error) {
          return caught(error);
        }
      },
    }),
    sessions: tool({
      description:
        "Past chats with this user. With no id: the list, newest first, with when each began and what it was about. " +
        "With an id: detail \"gist\" (default) is that chat's recap; detail \"full\" is its messages, " +
        "a page at a time (offset, limit; default 50, at most 200). Read the gist first; go full only for detail the gist lacks. Read only.",
      inputSchema: z.object({
        id: z.string().optional(),
        detail: z.enum(["gist", "full"]).optional(),
        offset: z.number().int().min(0).optional(),
        limit: z.number().int().min(1).max(200).optional(),
      }),
      execute: async ({ id, detail, offset, limit }) => {
        try {
          if (id === undefined) return await sessions.list(userId);
          if (detail === "full") return await sessions.transcript(userId, id, { offset, limit });
          return await sessions.read(userId, id);
        } catch (error) {
          return caught(error);
        }
      },
    }),
  };
  if (input.hasEmbedding) {
    tools.search = tool({
      description:
        "Search this user's files by meaning and by keywords together, best first. Finds a memory even when it uses different words from the question. Each hit has the file id, section, whether it is reliable, and the start of its text. Read only.",
      inputSchema: z.object({ query: z.string(), limit: z.number().optional() }),
      execute: async ({ query, limit }) => {
        try {
          return await withText(files, userId, await search.combined(userId, query, { limit }));
        } catch (error) {
          return caught(error);
        }
      },
    });
  }
  return tools;
}
