import { tool, type Tool, type ToolSet } from "ai";
import { z } from "zod";
import { isMemoryError, type MemoryCode } from "../errors.js";
import type { createFiles } from "../files/index.js";
import type { createSearch } from "../search/index.js";
import type { createTodos } from "../todos/index.js";
import type { createVersioning } from "../versioning/index.js";

/** A tool answers with its result, or with the error code a read refused with. */
type ReadTool<Input, Output> = Tool<Input, Output | { error: MemoryCode }>;

type Result<F extends (...args: never[]) => unknown> = Awaited<ReturnType<F>>;
type Files = ReturnType<typeof createFiles>;
type Search = ReturnType<typeof createSearch>;
type Versioning = ReturnType<typeof createVersioning>;
type Todos = ReturnType<typeof createTodos>;

/** The read-only tools mounted for one user. None of them can write. */
export type MemoryTools = {
  list: ReadTool<{ path?: string }, Result<Files["list"]>>;
  read: ReadTool<{ id: string }, Result<Files["read"]>>;
  grep: ReadTool<{ query: string; limit?: number }, Result<Search["lexical"]>>;
  log: ReadTool<{ limit?: number }, Result<Versioning["log"]>>;
  show: ReadTool<{ commit: string; fileId?: string }, Result<Versioning["show"]>>;
  diff: ReadTool<{ commit: string }, Result<Versioning["diff"]>>;
  todo_list: ReadTool<Record<string, never>, Result<Todos["list"]>>;
  todo_read: ReadTool<{ id: string }, Result<Todos["read"]>>;
};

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
}): MemoryTools {
  const { userId, files, search, versioning, todos } = input;
  return {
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
      description: "Keyword search over this user's files. Returns the section and whether the hit is reliable. Read only.",
      inputSchema: z.object({ query: z.string(), limit: z.number().optional() }),
      execute: async ({ query, limit }) => {
        try {
          return await search.lexical(userId, query, { limit });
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
  } satisfies ToolSet;
}
