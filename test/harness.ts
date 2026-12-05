import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { drizzle as drizzlePostgres } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import type { MemoryDatabase } from "../src/adapter/index.ts";
import { createMemory, ensureMemoryTables, inspectMemoryTables, memoryTableNames } from "../src/index.ts";

/**
 * The suite runs on in-process Postgres by default. Set TEST_DATABASE_URL to
 * point it at a real server instead, which is how the adapter's jsonb casts and
 * array handling get exercised for real.
 */
const url = process.env.TEST_DATABASE_URL;

export const backend = url ? "postgres" : "pglite";

type Connection = {
  db: MemoryDatabase;
  raw: (text: string) => Promise<Record<string, unknown>[]>;
  close: () => Promise<void>;
};

const open: Array<() => Promise<void>> = [];

async function connect(): Promise<Connection> {
  if (!url) {
    const client = new PGlite();
    open.push(async () => {
      await client.close();
    });
    return {
      db: drizzle(client) as unknown as MemoryDatabase,
      raw: async (text) => (await client.query<Record<string, unknown>>(text)).rows,
      close: async () => {
        await client.close();
      },
    };
  }

  // TLS follows the URL's sslmode, so a hosted database and a local CI service
  // container both work.
  const client = postgres(url, { max: 1 });
  open.push(async () => {
    await client.end();
  });
  return {
    db: drizzlePostgres(client) as unknown as MemoryDatabase,
    raw: async (text) => (await client.unsafe(text)) as unknown as Record<string, unknown>[],
    close: async () => {
      await client.end();
    },
  };
}

/**
 * A real server is one shared database, so it keeps one connection and each
 * test resets it by dropping the memory tables. Opening a client per test
 * exhausted the server's connection limit and paid a TLS handshake every time.
 * In-process, a fresh database is cheaper than dropping and recreating nine
 * tables, so it gets a new one each time.
 */
let shared: Promise<Connection> | null = null;

function connection(): Promise<Connection> {
  if (!url) return connect();
  shared ??= connect();
  return shared;
}

export async function closeAll() {
  if (shared) {
    const current = shared;
    shared = null;
    await (await current).close();
  }
  while (open.length > 0) {
    const close = open.pop();
    if (close) await close();
  }
}

/** Options for calling a tool's execute directly, outside a model loop. */
export const toolCall = { toolCallId: "test", messages: [], context: undefined };

/** The commit an applied store or correction made. Fails the test if it made none. */
export function committed(result: { commitId: string | null }): string {
  if (result.commitId === null) throw new Error("expected the ticket to make a commit");
  return result.commitId;
}

export async function setup() {
  const conn = await connection();

  if (url) {
    // Drop in reverse creation order so dependent tables go first.
    for (const name of [...memoryTableNames].reverse()) {
      await conn.raw(`drop table if exists ${name} cascade`);
    }
  }

  await conn.raw("drop table if exists notes cascade");
  await conn.raw("create table notes (id text primary key)");
  await conn.raw("insert into notes (id) values ('keep')");

  const before = await inspectMemoryTables(conn.db);
  await ensureMemoryTables(conn.db);
  const memory = createMemory({ db: conn.db });
  await memory.users.create({
    id: "ada",
    name: "Ada",
    timezone: "Asia/Kolkata",
    email: "ada@example.com",
  });
  const user = await memory.for("ada");

  return { db: conn.db, raw: conn.raw, memory, user, before };
}
