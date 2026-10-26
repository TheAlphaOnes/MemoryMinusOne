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

async function connect(): Promise<Connection> {
  if (!url) {
    const client = new PGlite();
    return {
      db: drizzle(client) as unknown as MemoryDatabase,
      raw: async (text) => (await client.query<Record<string, unknown>>(text)).rows,
      close: async () => {
        await client.close();
      },
    };
  }

  const client = postgres(url, { ssl: "require", max: 1 });
  return {
    db: drizzlePostgres(client) as unknown as MemoryDatabase,
    raw: async (text) => (await client.unsafe(text)) as unknown as Record<string, unknown>[],
    close: async () => {
      await client.end();
    },
  };
}

/**
 * One connection for the whole run. Opening a client per test exhausts the
 * server's connection limit and pays a TLS handshake every time.
 */
let shared: Promise<Connection> | null = null;

function connection(): Promise<Connection> {
  shared ??= connect();
  return shared;
}

export async function closeAll() {
  if (!shared) return;
  const current = shared;
  shared = null;
  await (await current).close();
}

export async function setup() {
  const conn = await connection();

  // Drop in reverse creation order so dependent tables go first.
  for (const name of [...memoryTableNames].reverse()) {
    await conn.raw(`drop table if exists ${name} cascade`);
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
