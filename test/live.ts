import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import {
  createMemory,
  ensureMemoryTables,
  formulaDecisionPlugin,
  inspectMemoryTables,
} from "../src/index.ts";
import { textModel } from "./fakes.ts";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is required");

const userId = "mmo-live-test";
const sqlClient = postgres(url, { ssl: "require", max: 1 });
const db = drizzle(sqlClient);

const foreignBefore = await sqlClient<{ table_name: string }[]>`
  select table_name from information_schema.tables
  where table_schema = 'public' and table_name not like 'mmo_%'
  order by table_name
`;

const before = await inspectMemoryTables(db);
await ensureMemoryTables(db);
const after = await inspectMemoryTables(db);

const memory = createMemory({ db });
const existing = await sqlClient<{ id: string }[]>`select id from mmo_user where id = ${userId}`;
if (existing.length === 0) {
  await memory.users.create({
    id: userId,
    name: "Live Test",
    timezone: "Asia/Kolkata",
    email: null,
  });
}
const user = await memory.for(userId);

const plugin = formulaDecisionPlugin([
  {
    test: (input) => input.text.toLowerCase().includes("pasta"),
    ticket: {
      action: "store",
      sector: "knowledge/preferences/",
      type: "preference",
      fileId: "dining",
      facts: ["Loves pasta."],
      aliases: ["pasta", "takeout"],
      reason: "live test",
    },
  },
]);

const ticket = await user.decisions.decide({ source: "turn", text: "I love pasta" }, { plugin });
await user.decisions.apply(ticket);
const read = await user.files.read("dining");
const takeout = await user.search.lexical("takeout");
const miss = await user.search.lexical("Italian noodles I enjoy");
await user.sessions.open({ sessionId: "live-chat" });
await user.sessions.compact({
  sessionId: "live-chat",
  messages: [{ role: "user", content: "pasta tonight" }],
  model: textModel(JSON.stringify({
    anchors: ["dinner"],
    openLoops: [],
    identifiers: ["live"],
    completed: [],
  })),
});
const packet = await user.context.assemble({ sessionId: "live-chat" });
const commits = await user.history.log();

const foreignAfter = await sqlClient<{ table_name: string }[]>`
  select table_name from information_schema.tables
  where table_schema = 'public' and table_name not like 'mmo_%'
  order by table_name
`;

await sqlClient`delete from mmo_decision where user_id = ${userId}`;
await sqlClient`delete from mmo_embedding where user_id = ${userId}`;
await sqlClient`delete from mmo_head where user_id = ${userId}`;
await sqlClient`delete from mmo_file_revision where user_id = ${userId}`;
await sqlClient`delete from mmo_commit where user_id = ${userId}`;
await sqlClient`delete from mmo_session_recap where user_id = ${userId}`;
await sqlClient`delete from mmo_todo where user_id = ${userId}`;
await sqlClient`delete from mmo_profile where user_id = ${userId}`;
await sqlClient`delete from mmo_user where id = ${userId}`;

const report = {
  foreignTablesUnchanged:
    foreignBefore.map((row) => row.table_name).join() === foreignAfter.map((row) => row.table_name).join(),
  foreignTableCount: foreignAfter.length,
  tablesCreated: after.present.filter((name) => before.missing.includes(name)),
  fileKind: read.kind,
  fileSection: read.path,
  takeoutHit: takeout[0]?.fileId ?? null,
  paraphraseMisses: miss.length === 0,
  sessionInPacket: packet.recap.anchors[0] ?? null,
  commits: commits.length,
};

console.log(JSON.stringify(report, null, 2));

const ok =
  report.foreignTablesUnchanged &&
  report.fileKind === "preference" &&
  report.fileSection === "knowledge/preferences/" &&
  report.takeoutHit === "dining" &&
  report.paraphraseMisses &&
  report.sessionInPacket === "dinner" &&
  report.commits === 1;

await sqlClient.end();
if (!ok) process.exit(1);
