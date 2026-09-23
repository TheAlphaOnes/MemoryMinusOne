import { sql } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { MemoryError } from "../errors.js";
import type {
  Actor,
  CommitFile,
  CommitRow,
  EmbeddingRow,
  FileRevision,
  MemoryPort,
  ProfileRow,
  SessionRow,
  TodoRow,
  UserRow,
} from "../port/index.js";

export const memoryTableNames = [
  "mmo_user",
  "mmo_commit",
  "mmo_file_revision",
  "mmo_head",
  "mmo_session_recap",
  "mmo_todo",
  "mmo_profile",
  "mmo_embedding",
  "mmo_decision",
] as const;

type Statement = ReturnType<typeof sql>;

export type MemoryDatabase = {
  execute: (query: Statement) => Promise<unknown>;
  transaction: <T>(fn: (tx: MemoryDatabase) => Promise<T>) => Promise<T>;
  // Drizzle declares its dialect as an internal constructor parameter, so no
  // real Drizzle instance exposes it in its type. Read it defensively.
  dialect?: { constructor: { name: string } };
};

function rowsOf(result: unknown): Record<string, unknown>[] {
  if (Array.isArray(result)) return result as Record<string, unknown>[];
  if (result && typeof result === "object" && "rows" in result && Array.isArray(result.rows)) {
    return result.rows as Record<string, unknown>[];
  }
  return [];
}

function textArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String);
  if (typeof value === "string") return JSON.parse(value) as string[];
  return [];
}

function numberArray(value: unknown): number[] {
  if (Array.isArray(value)) return value.map(Number);
  if (typeof value === "string") return JSON.parse(value) as number[];
  return [];
}

function jsonParam(value: unknown): Statement {
  return sql`${JSON.stringify(value)}::jsonb`;
}

function id(): string {
  return randomBytes(4).toString("hex");
}

function now(): string {
  return new Date().toISOString();
}

export function assertPostgres(db: MemoryDatabase): void {
  const name = db.dialect?.constructor?.name ?? "";
  if (!name.toLowerCase().includes("pg")) {
    throw new MemoryError("unsupported_dialect", name || "unknown");
  }
}

const ensureStatements = [
  sql`create table if not exists mmo_user (
    id text primary key,
    name text,
    timezone text,
    email text
  )`,
  sql`create table if not exists mmo_commit (
    id text primary key,
    user_id text not null,
    parent_id text,
    actor text not null,
    message text not null,
    created_at timestamptz not null
  )`,
  sql`create table if not exists mmo_file_revision (
    revision_id text primary key,
    commit_id text not null,
    user_id text not null,
    file_id text not null,
    path text not null,
    kind text not null,
    aliases jsonb not null,
    facts jsonb not null,
    links jsonb not null,
    removed boolean not null
  )`,
  sql`create table if not exists mmo_head (
    user_id text not null,
    file_id text not null,
    revision_id text not null,
    primary key (user_id, file_id)
  )`,
  sql`create table if not exists mmo_session_recap (
    user_id text not null,
    session_id text not null,
    opened_at timestamptz not null,
    written_at timestamptz,
    from_message_id text,
    to_message_id text,
    anchors jsonb not null,
    open_loops jsonb not null,
    identifiers jsonb not null,
    completed jsonb not null,
    primary key (user_id, session_id)
  )`,
  sql`create table if not exists mmo_todo (
    user_id text not null,
    id text not null,
    title text not null,
    body text not null,
    owner text not null,
    status text not null,
    created_at timestamptz not null,
    updated_at timestamptz not null,
    primary key (user_id, id)
  )`,
  sql`create table if not exists mmo_profile (
    user_id text primary key,
    life text,
    autonomy text,
    voice text,
    generated_at timestamptz
  )`,
  sql`create table if not exists mmo_embedding (
    user_id text not null,
    file_id text not null,
    model_id text not null,
    revision_key text not null,
    vector jsonb not null,
    primary key (user_id, file_id, model_id)
  )`,
  sql`create table if not exists mmo_decision (
    id text primary key,
    user_id text not null,
    action text not null,
    reason text not null,
    ticket jsonb not null,
    commit_id text,
    created_at timestamptz not null
  )`,
];

export async function inspectMemoryTables(db: MemoryDatabase): Promise<{ present: string[]; missing: string[] }> {
  assertPostgres(db);
  const found = rowsOf(
    await db.execute(sql`select table_name from information_schema.tables where table_schema = 'public'`),
  ).map((row) => String(row.table_name));
  const present = memoryTableNames.filter((name) => found.includes(name));
  const missing = memoryTableNames.filter((name) => !found.includes(name));
  return { present: [...present], missing: [...missing] };
}

export async function ensureMemoryTables(db: MemoryDatabase): Promise<void> {
  assertPostgres(db);
  for (const statement of ensureStatements) await db.execute(statement);
}

function revisionFrom(row: Record<string, unknown>, committedAt: string): FileRevision {
  return {
    revisionId: String(row.revision_id),
    commitId: String(row.commit_id),
    committedAt,
    fileId: String(row.file_id),
    path: String(row.path),
    kind: String(row.kind),
    aliases: textArray(row.aliases),
    facts: textArray(row.facts),
    links: textArray(row.links),
    removed: row.removed === true || row.removed === "t" || row.removed === "true",
  };
}

function sessionFrom(row: Record<string, unknown>): SessionRow {
  return {
    sessionId: String(row.session_id),
    openedAt: new Date(String(row.opened_at)).toISOString(),
    writtenAt: row.written_at == null ? null : new Date(String(row.written_at)).toISOString(),
    fromMessageId: row.from_message_id == null ? null : String(row.from_message_id),
    toMessageId: row.to_message_id == null ? null : String(row.to_message_id),
    anchors: textArray(row.anchors),
    openLoops: textArray(row.open_loops),
    identifiers: textArray(row.identifiers),
    completed: textArray(row.completed),
  };
}

export function createPort(db: MemoryDatabase): MemoryPort {
  assertPostgres(db);

  async function headCommitId(userId: string, tx: MemoryDatabase = db): Promise<string | null> {
    const found = rowsOf(
      await tx.execute(sql`
        select id from mmo_commit c
        where c.user_id = ${userId}
          and not exists (
            select 1 from mmo_commit child
            where child.user_id = c.user_id and child.parent_id = c.id
          )
      `),
    );
    return found[0] ? String(found[0].id) : null;
  }

  return {
    async insertUser(input) {
      await db.execute(sql`
        insert into mmo_user (id, name, timezone, email)
        values (${input.id}, ${input.name}, ${input.timezone}, ${input.email})
      `);
    },
    async getUser(userId) {
      const found = rowsOf(await db.execute(sql`select id, name, timezone, email from mmo_user where id = ${userId}`));
      const row = found[0];
      if (!row) return null;
      return {
        id: String(row.id),
        name: row.name == null ? null : String(row.name),
        timezone: row.timezone == null ? null : String(row.timezone),
        email: row.email == null ? null : String(row.email),
      };
    },
    async updateIdentity(userId, input) {
      await db.execute(sql`
        update mmo_user set name = ${input.name}, timezone = ${input.timezone}, email = ${input.email}
        where id = ${userId}
      `);
    },
    async commit(input) {
      return db.transaction(async (tx) => {
        await tx.execute(sql`select id from mmo_user where id = ${input.userId} for update`);
        const parentId = await headCommitId(input.userId, tx);
        const commitId = id();
        const createdAt = now();
        await tx.execute(sql`
          insert into mmo_commit (id, user_id, parent_id, actor, message, created_at)
          values (${commitId}, ${input.userId}, ${parentId}, ${input.actor}, ${input.message}, ${createdAt})
        `);
        for (const file of input.files) {
          const revisionId = id();
          await tx.execute(sql`
            insert into mmo_file_revision (
              revision_id, commit_id, user_id, file_id, path, kind, aliases, facts, links, removed
            ) values (
              ${revisionId}, ${commitId}, ${input.userId}, ${file.fileId}, ${file.path}, ${file.kind},
              ${jsonParam(file.aliases)}, ${jsonParam(file.facts)}, ${jsonParam(file.links)}, ${file.removed}
            )
          `);
          if (file.removed) {
            await tx.execute(sql`delete from mmo_head where user_id = ${input.userId} and file_id = ${file.fileId}`);
          } else {
            await tx.execute(sql`
              insert into mmo_head (user_id, file_id, revision_id)
              values (${input.userId}, ${file.fileId}, ${revisionId})
              on conflict (user_id, file_id) do update set revision_id = excluded.revision_id
            `);
          }
        }
        return { commitId, parentId };
      });
    },
    async log(userId) {
      const commits = rowsOf(
        await db.execute(sql`
          select id, parent_id, actor, message, created_at
          from mmo_commit where user_id = ${userId}
          order by created_at desc
        `),
      );
      const result: CommitRow[] = [];
      for (const row of commits) {
        const files = rowsOf(
          await db.execute(sql`
            select file_id from mmo_file_revision where user_id = ${userId} and commit_id = ${String(row.id)}
          `),
        );
        result.push({
          id: String(row.id),
          parentId: row.parent_id == null ? null : String(row.parent_id),
          actor: String(row.actor) as Actor,
          message: String(row.message),
          createdAt: new Date(String(row.created_at)).toISOString(),
          fileIds: files.map((file) => String(file.file_id)),
        });
      }
      return result;
    },
    async getCommit(userId, commitId) {
      const logRows = await this.log(userId);
      return logRows.find((row) => row.id === commitId) ?? null;
    },
    async revisionsInCommit(userId, commitId) {
      const commit = rowsOf(
        await db.execute(sql`select created_at from mmo_commit where user_id = ${userId} and id = ${commitId}`),
      )[0];
      if (!commit) return [];
      const at = new Date(String(commit.created_at)).toISOString();
      return rowsOf(
        await db.execute(sql`
          select * from mmo_file_revision where user_id = ${userId} and commit_id = ${commitId}
        `),
      ).map((row) => revisionFrom(row, at));
    },
    async headFiles(userId) {
      return rowsOf(
        await db.execute(sql`
          select r.*, c.created_at
          from mmo_head h
          join mmo_file_revision r on r.revision_id = h.revision_id and r.user_id = h.user_id
          join mmo_commit c on c.id = r.commit_id and c.user_id = h.user_id
          where h.user_id = ${userId}
        `),
      ).map((row) => revisionFrom(row, new Date(String(row.created_at)).toISOString()));
    },
    async headFile(userId, fileId) {
      const files = await this.headFiles(userId);
      return files.find((file) => file.fileId === fileId) ?? null;
    },
    async fileAsOf(userId, commitId, fileId) {
      const commits = rowsOf(
        await db.execute(sql`select id, parent_id, created_at from mmo_commit where user_id = ${userId}`),
      );
      const byId = new Map(commits.map((row) => [String(row.id), row]));
      if (!byId.has(commitId)) return null;
      const lineage: string[] = [];
      let cursor: string | null = commitId;
      const seen = new Set<string>();
      while (cursor && !seen.has(cursor)) {
        seen.add(cursor);
        lineage.push(cursor);
        const row = byId.get(cursor);
        cursor = row?.parent_id == null ? null : String(row.parent_id);
      }
      const revisions = rowsOf(
        await db.execute(sql`
          select r.*, c.created_at from mmo_file_revision r
          join mmo_commit c on c.id = r.commit_id and c.user_id = r.user_id
          where r.user_id = ${userId} and r.file_id = ${fileId}
        `),
      );
      for (const ancestor of lineage) {
        const row = revisions.find((revision) => String(revision.commit_id) === ancestor);
        if (row) return revisionFrom(row, new Date(String(row.created_at)).toISOString());
      }
      return null;
    },
    async openSession(userId, sessionId, openedAt) {
      const existing = await this.readSession(userId, sessionId);
      if (existing) return existing;
      await db.execute(sql`
        insert into mmo_session_recap (
          user_id, session_id, opened_at, anchors, open_loops, identifiers, completed
        ) values (
          ${userId}, ${sessionId}, ${openedAt}, ${jsonParam([])}, ${jsonParam([])}, ${jsonParam([])}, ${jsonParam([])}
        )
      `);
      const opened = await this.readSession(userId, sessionId);
      if (!opened) throw new MemoryError("invalid_recap");
      return opened;
    },
    async writeSession(userId, sessionId, recap) {
      const existing = await this.readSession(userId, sessionId);
      const openedAt = existing?.openedAt ?? recap.openedAt ?? now();
      if (!existing) {
        await db.execute(sql`
          insert into mmo_session_recap (
            user_id, session_id, opened_at, written_at, from_message_id, to_message_id,
            anchors, open_loops, identifiers, completed
          ) values (
            ${userId}, ${sessionId}, ${openedAt}, ${recap.writtenAt}, ${recap.fromMessageId}, ${recap.toMessageId},
            ${jsonParam(recap.anchors)}, ${jsonParam(recap.openLoops)}, ${jsonParam(recap.identifiers)}, ${jsonParam(recap.completed)}
          )
        `);
        return;
      }
      await db.execute(sql`
        update mmo_session_recap set
          written_at = ${recap.writtenAt},
          from_message_id = ${recap.fromMessageId},
          to_message_id = ${recap.toMessageId},
          anchors = ${jsonParam(recap.anchors)},
          open_loops = ${jsonParam(recap.openLoops)},
          identifiers = ${jsonParam(recap.identifiers)},
          completed = ${jsonParam(recap.completed)}
        where user_id = ${userId} and session_id = ${sessionId}
      `);
    },
    async readSession(userId, sessionId) {
      const row = rowsOf(
        await db.execute(sql`
          select * from mmo_session_recap where user_id = ${userId} and session_id = ${sessionId}
        `),
      )[0];
      return row ? sessionFrom(row) : null;
    },
    async listSessions(userId) {
      return rowsOf(await db.execute(sql`select * from mmo_session_recap where user_id = ${userId}`)).map(sessionFrom);
    },
    async addTodo(userId, todo) {
      await db.execute(sql`
        insert into mmo_todo (user_id, id, title, body, owner, status, created_at, updated_at)
        values (${userId}, ${todo.id}, ${todo.title}, ${todo.body}, ${todo.owner}, ${todo.status}, ${todo.createdAt}, ${todo.updatedAt})
      `);
    },
    async listTodos(userId) {
      return rowsOf(
        await db.execute(sql`select * from mmo_todo where user_id = ${userId} order by status asc, created_at asc`),
      ).map(todoFrom);
    },
    async readTodo(userId, todoId) {
      const row = rowsOf(
        await db.execute(sql`select * from mmo_todo where user_id = ${userId} and id = ${todoId}`),
      )[0];
      return row ? todoFrom(row) : null;
    },
    async completeTodo(userId, todoId, updatedAt) {
      const existing = await this.readTodo(userId, todoId);
      if (!existing) return null;
      if (existing.status === "done") return existing;
      await db.execute(sql`
        update mmo_todo set status = 'done', updated_at = ${updatedAt}
        where user_id = ${userId} and id = ${todoId}
      `);
      return this.readTodo(userId, todoId);
    },
    async getProfile(userId) {
      const row = rowsOf(await db.execute(sql`select * from mmo_profile where user_id = ${userId}`))[0];
      if (!row) return null;
      return {
        life: row.life == null ? null : String(row.life),
        autonomy: row.autonomy == null ? null : String(row.autonomy),
        voice: row.voice == null ? null : String(row.voice),
        generatedAt: row.generated_at == null ? null : new Date(String(row.generated_at)).toISOString(),
      } satisfies ProfileRow;
    },
    async setProfile(userId, profile) {
      await db.execute(sql`
        insert into mmo_profile (user_id, life, autonomy, voice, generated_at)
        values (${userId}, ${profile.life}, ${profile.autonomy}, ${profile.voice}, ${profile.generatedAt})
        on conflict (user_id) do update set
          life = excluded.life,
          autonomy = excluded.autonomy,
          voice = excluded.voice,
          generated_at = excluded.generated_at
      `);
    },
    async upsertEmbedding(userId, row: EmbeddingRow) {
      await db.execute(sql`
        insert into mmo_embedding (user_id, file_id, model_id, revision_key, vector)
        values (${userId}, ${row.fileId}, ${row.modelId}, ${row.revisionKey}, ${jsonParam(row.vector)})
        on conflict (user_id, file_id, model_id) do update set
          revision_key = excluded.revision_key,
          vector = excluded.vector
      `);
    },
    async listEmbeddings(userId, modelId) {
      return rowsOf(
        await db.execute(sql`select * from mmo_embedding where user_id = ${userId} and model_id = ${modelId}`),
      ).map((row) => ({
        fileId: String(row.file_id),
        modelId: String(row.model_id),
        revisionKey: String(row.revision_key),
        vector: numberArray(row.vector),
      }));
    },
    async insertDecision(input) {
      await db.execute(sql`
        insert into mmo_decision (id, user_id, action, reason, ticket, commit_id, created_at)
        values (${id()}, ${input.userId}, ${input.action}, ${input.reason}, ${jsonParam(input.ticket)}, ${input.commitId}, ${input.createdAt})
      `);
    },
  };
}

function todoFrom(row: Record<string, unknown>): TodoRow {
  return {
    id: String(row.id),
    title: String(row.title),
    body: String(row.body),
    owner: String(row.owner),
    status: row.status === "done" ? "done" : "pending",
    createdAt: new Date(String(row.created_at)).toISOString(),
    updatedAt: new Date(String(row.updated_at)).toISOString(),
  };
}

export type { CommitFile };
