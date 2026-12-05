import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { createMemory, ensureMemoryTables } from "../src/index.ts";

/** Times decisions.apply as one user's memory grows, and counts the statements each write sends. */
const url = process.env.MMO_DATABASE_URL;
if (!url) throw new Error("MMO_DATABASE_URL is required");
let statements = 0;
const sql = postgres(url, { max: 4, onnotice: () => {}, debug: () => { statements += 1; } });
const db = drizzle(sql) as never;
await ensureMemoryTables(db);
const memory = createMemory({ db });
const id = `profile-${Date.now()}`;
await memory.users.create({ id, name: id, timezone: "UTC", email: null });
const user = await memory.for(id);
const total = Number(process.argv[2] ?? 400);
let mark = Date.now();
let before = statements;
for (let index = 0; index < total; index += 1) {
  await user.decisions.apply({ action: "store", sector: "knowledge/facts/", fileId: `f${index}`, facts: [`fact number ${index}`], reason: "profile" });
  if ((index + 1) % 100 === 0) {
    console.log(`writes ${index - 98}-${index + 1}: ${((Date.now() - mark) / 100).toFixed(1)} ms each, ${((statements - before) / 100).toFixed(1)} statements each`);
    mark = Date.now();
    before = statements;
  }
}
await memory.users.delete(id);
await sql.end();
