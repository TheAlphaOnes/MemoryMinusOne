import { sql } from "drizzle-orm";
import { MemoryError } from "../errors.js";
import { newId } from "../utilities/index.js";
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
  TranscriptMessage,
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
    email text,
    head_commit_id text
  )`,
  // The latest commit, kept on the row every commit already locks, so finding
  // a write's parent does not scan the user's history. Added in place to
  // tables created before it; a null is backfilled by the next commit.
  sql`alter table mmo_user add column if not exists head_commit_id text`,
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
    transcript jsonb not null default '[]'::jsonb,
    primary key (user_id, session_id)
  )`,
  // Tables created before transcripts were kept gain the column here. This
  // only ever adds a column to an mmo_ table; it changes nothing else.
  sql`alter table mmo_session_recap add column if not exists transcript jsonb not null default '[]'::jsonb`,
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

/**
 * Every per-user read filters on user_id first. Without these, each read is
 * a sequential scan of a table every user shares. Names keep the mmo_ prefix,
 * like the tables.
 */
const memoryIndexes = {
  mmo_commit_user_parent_idx: sql`create index if not exists mmo_commit_user_parent_idx on mmo_commit (user_id, parent_id)`,
  mmo_file_revision_user_file_idx: sql`create index if not exists mmo_file_revision_user_file_idx on mmo_file_revision (user_id, file_id)`,
  mmo_file_revision_user_commit_idx: sql`create index if not exists mmo_file_revision_user_commit_idx on mmo_file_revision (user_id, commit_id)`,
  mmo_decision_user_idx: sql`create index if not exists mmo_decision_user_idx on mmo_decision (user_id, created_at)`,
};

export const memoryIndexNames = Object.keys(memoryIndexes) as Array<keyof typeof memoryIndexes>;

/**
 * Looks in the schema unqualified names resolve to, which is where
 * ensureMemoryTables creates them. A connection with a search_path other than
 * public sees its own tables, not public's.
 */
export async function inspectMemoryTables(
  db: MemoryDatabase,
): Promise<{ present: string[]; missing: string[]; missingIndexes: string[] }> {
  assertPostgres(db);
  const found = rowsOf(
    await db.execute(sql`select table_name from information_schema.tables where table_schema = current_schema()`),
  ).map((row) => String(row.table_name));
  const indexes = rowsOf(
    await db.execute(sql`select indexname from pg_indexes where schemaname = current_schema()`),
  ).map((row) => String(row.indexname));
  const present = memoryTableNames.filter((name) => found.includes(name));
  const missing = memoryTableNames.filter((name) => !found.includes(name));
  const missingIndexes = memoryIndexNames.filter((name) => !indexes.includes(name));
  return { present: [...present], missing: [...missing], missingIndexes };
}

export async function ensureMemoryTables(db: MemoryDatabase): Promise<void> {
  assertPostgres(db);
  for (const statement of ensureStatements) await db.execute(statement);
  for (const statement of Object.values(memoryIndexes)) await db.execute(statement);
}

function isoTime(value: unknown): string {
  return new Date(String(value)).toISOString();
}

function commitFrom(row: Record<string, unknown>): CommitRow {
  return {
    id: String(row.id),
    parentId: row.parent_id == null ? null : String(row.parent_id),
    actor: String(row.actor) as Actor,
    message: String(row.message),
    createdAt: isoTime(row.created_at),
    fileIds: textArray(row.file_ids),
  };
}

/**
 * Newest first, by following parents from the head. Two commits can share a
 * timestamp, so time alone cannot order them; the parent chain can. A commit
 * the walk does not reach (there should be none) is appended by time.
 */
function inLineage(commits: CommitRow[]): CommitRow[] {
  const byId = new Map(commits.map((commit) => [commit.id, commit]));
  const parents = new Set(commits.map((commit) => commit.parentId).filter((id): id is string => id !== null));
  const head = commits.find((commit) => !parents.has(commit.id));
  const ordered: CommitRow[] = [];
  const seen = new Set<string>();
  for (let cursor = head; cursor && !seen.has(cursor.id); cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined) {
    seen.add(cursor.id);
    ordered.push(cursor);
  }
  const rest = commits.filter((commit) => !seen.has(commit.id)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return [...ordered, ...rest];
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

/**
 * Every session read but readTranscript names its columns, so listing,
 * searching, and assembling context never load a chat's full transcript.
 */
const sessionColumns = sql.raw(
  "session_id, opened_at, written_at, from_message_id, to_message_id, anchors, open_loops, identifiers, completed",
);

function transcriptFrom(value: unknown): TranscriptMessage[] {
  const list = typeof value === "string" ? (JSON.parse(value) as unknown) : value;
  if (!Array.isArray(list)) return [];
  return list.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];
    const message = entry as Record<string, unknown>;
    const out: TranscriptMessage = { role: String(message.role), content: String(message.content) };
    if (typeof message.id === "string") out.id = message.id;
    return [out];
  });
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

  /** The latest commit found from history: the one with no child. Used once per user, to backfill head_commit_id. */
  async function scanHeadCommitId(userId: string, tx: MemoryDatabase): Promise<string | null> {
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
    async deleteUser(userId) {
      await db.transaction(async (tx) => {
        for (const table of memoryTableNames) {
          if (table === "mmo_user") continue;
          await tx.execute(sql`delete from ${sql.identifier(table)} where user_id = ${userId}`);
        }
        await tx.execute(sql`delete from mmo_user where id = ${userId}`);
      });
    },
    async updateIdentity(userId, input) {
      await db.execute(sql`
        update mmo_user set name = ${input.name}, timezone = ${input.timezone}, email = ${input.email}
        where id = ${userId}
      `);
    },
    async commit(input) {
      return db.transaction(async (tx) => {
        const locked = rowsOf(await tx.execute(sql`select head_commit_id from mmo_user where id = ${input.userId} for update`))[0];
        const parentId = locked?.head_commit_id != null ? String(locked.head_commit_id) : await scanHeadCommitId(input.userId, tx);
        const commitId = newId();
        const createdAt = now();
        await tx.execute(sql`
          insert into mmo_commit (id, user_id, parent_id, actor, message, created_at)
          values (${commitId}, ${input.userId}, ${parentId}, ${input.actor}, ${input.message}, ${createdAt})
        `);
        for (const file of input.files) {
          const revisionId = newId();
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
        await tx.execute(sql`update mmo_user set head_commit_id = ${commitId} where id = ${input.userId}`);
        if (input.decision) {
          // The audit row commits with the change it records: one disk sync, and
          // never a commit without its decision or a decision without its commit.
          await tx.execute(sql`
            insert into mmo_decision (id, user_id, action, reason, ticket, commit_id, created_at)
            values (${newId()}, ${input.userId}, ${input.decision.action}, ${input.decision.reason}, ${jsonParam(input.decision.ticket)}, ${commitId}, ${input.decision.createdAt})
          `);
        }
        return { commitId, parentId };
      });
    },
    async log(userId) {
      const rows = rowsOf(
        await db.execute(sql`
          select c.id, c.parent_id, c.actor, c.message, c.created_at,
            coalesce(array_agg(r.file_id order by r.file_id) filter (where r.file_id is not null), '{}') as file_ids
          from mmo_commit c
          left join mmo_file_revision r on r.user_id = c.user_id and r.commit_id = c.id
          where c.user_id = ${userId}
          group by c.id, c.parent_id, c.actor, c.message, c.created_at
        `),
      ).map(commitFrom);
      return inLineage(rows);
    },
    async getCommit(userId, commitId) {
      const row = rowsOf(
        await db.execute(sql`
          select c.id, c.parent_id, c.actor, c.message, c.created_at,
            coalesce(array_agg(r.file_id order by r.file_id) filter (where r.file_id is not null), '{}') as file_ids
          from mmo_commit c
          left join mmo_file_revision r on r.user_id = c.user_id and r.commit_id = c.id
          where c.user_id = ${userId} and c.id = ${commitId}
          group by c.id, c.parent_id, c.actor, c.message, c.created_at
        `),
      )[0];
      return row ? commitFrom(row) : null;
    },
    async revisionsInCommit(userId, commitId) {
      return rowsOf(
        await db.execute(sql`
          select r.*, c.created_at from mmo_file_revision r
          join mmo_commit c on c.id = r.commit_id and c.user_id = r.user_id
          where r.user_id = ${userId} and r.commit_id = ${commitId}
          order by r.file_id
        `),
      ).map((row) => revisionFrom(row, isoTime(row.created_at)));
    },
    async headFiles(userId) {
      return rowsOf(
        await db.execute(sql`
          select r.*, c.created_at
          from mmo_head h
          join mmo_file_revision r on r.revision_id = h.revision_id and r.user_id = h.user_id
          join mmo_commit c on c.id = r.commit_id and c.user_id = h.user_id
          where h.user_id = ${userId}
          order by r.file_id
        `),
      ).map((row) => revisionFrom(row, isoTime(row.created_at)));
    },
    async headFile(userId, fileId) {
      const row = rowsOf(
        await db.execute(sql`
          select r.*, c.created_at
          from mmo_head h
          join mmo_file_revision r on r.revision_id = h.revision_id and r.user_id = h.user_id
          join mmo_commit c on c.id = r.commit_id and c.user_id = h.user_id
          where h.user_id = ${userId} and h.file_id = ${fileId}
        `),
      )[0];
      return row ? revisionFrom(row, isoTime(row.created_at)) : null;
    },
    async fileAsOf(userId, commitId, fileId) {
      // Walk from the commit to the root and take the nearest revision of the
      // file. The depth bound stops the walk if a parent chain ever loops.
      const row = rowsOf(
        await db.execute(sql`
          with recursive lineage (id, parent_id, depth) as (
            select id, parent_id, 0 from mmo_commit where user_id = ${userId} and id = ${commitId}
            union all
            select c.id, c.parent_id, l.depth + 1
            from mmo_commit c
            join lineage l on c.id = l.parent_id
            where c.user_id = ${userId} and l.depth < 1000000
          )
          select r.*, c.created_at
          from lineage l
          join mmo_file_revision r on r.user_id = ${userId} and r.commit_id = l.id and r.file_id = ${fileId}
          join mmo_commit c on c.user_id = ${userId} and c.id = l.id
          order by l.depth
          limit 1
        `),
      )[0];
      return row ? revisionFrom(row, isoTime(row.created_at)) : null;
    },
    async writeSession(userId, sessionId, recap) {
      const existing = await this.readSession(userId, sessionId);
      const openedAt = existing?.openedAt ?? recap.openedAt ?? now();
      if (!existing) {
        await db.execute(sql`
          insert into mmo_session_recap (
            user_id, session_id, opened_at, written_at, from_message_id, to_message_id,
            anchors, open_loops, identifiers, completed, transcript
          ) values (
            ${userId}, ${sessionId}, ${openedAt}, ${recap.writtenAt}, ${recap.fromMessageId}, ${recap.toMessageId},
            ${jsonParam(recap.anchors)}, ${jsonParam(recap.openLoops)}, ${jsonParam(recap.identifiers)}, ${jsonParam(recap.completed)},
            ${jsonParam(recap.transcript)}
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
          completed = ${jsonParam(recap.completed)},
          transcript = ${jsonParam(recap.transcript)}
        where user_id = ${userId} and session_id = ${sessionId}
      `);
    },
    async readSession(userId, sessionId) {
      const row = rowsOf(
        await db.execute(sql`
          select ${sessionColumns} from mmo_session_recap where user_id = ${userId} and session_id = ${sessionId}
        `),
      )[0];
      return row ? sessionFrom(row) : null;
    },
    async listSessions(userId) {
      return rowsOf(
        await db.execute(sql`
          select ${sessionColumns} from mmo_session_recap where user_id = ${userId}
          order by opened_at desc, session_id
        `),
      ).map(sessionFrom);
    },
    async readTranscript(userId, sessionId) {
      const row = rowsOf(
        await db.execute(sql`
          select transcript from mmo_session_recap where user_id = ${userId} and session_id = ${sessionId}
        `),
      )[0];
      return row ? transcriptFrom(row.transcript) : null;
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
    async upsertEmbeddings(userId, rows: EmbeddingRow[]) {
      // 500 rows a statement keeps each insert well under Postgres' parameter limit.
      for (let start = 0; start < rows.length; start += 500) {
        const batch = rows.slice(start, start + 500);
        const values = sql.join(
          batch.map((row) => sql`(${userId}, ${row.fileId}, ${row.modelId}, ${row.revisionKey}, ${jsonParam(row.vector)})`),
          sql`, `,
        );
        await db.execute(sql`
          insert into mmo_embedding (user_id, file_id, model_id, revision_key, vector)
          values ${values}
          on conflict (user_id, file_id, model_id) do update set
            revision_key = excluded.revision_key,
            vector = excluded.vector
        `);
      }
    },
    async listEmbeddingKeys(userId, modelId) {
      return rowsOf(
        await db.execute(sql`select file_id, revision_key from mmo_embedding where user_id = ${userId} and model_id = ${modelId}`),
      ).map((row) => ({ fileId: String(row.file_id), revisionKey: String(row.revision_key) }));
    },
    async scanEmbeddings(userId, modelId, after, limit) {
      const page = after === null ? sql`` : sql` and file_id > ${after}`;
      return rowsOf(
        await db.execute(sql`
          select file_id, model_id, revision_key, vector from mmo_embedding
          where user_id = ${userId} and model_id = ${modelId}${page}
          order by file_id limit ${limit}
        `),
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
        values (${newId()}, ${input.userId}, ${input.action}, ${input.reason}, ${jsonParam(input.ticket)}, ${input.commitId}, ${input.createdAt})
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
