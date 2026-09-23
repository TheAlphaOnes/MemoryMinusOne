import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import {
  createMemory,
  ensureMemoryTables,
  formulaDecisionPlugin,
} from "../../../../dist/index.js";

const userId = "eve-eval";

const plugin = formulaDecisionPlugin([
  {
    test: (input) => /pasta/i.test(input.text),
    ticket: {
      action: "store",
      sector: "knowledge/preferences/",
      type: "preference",
      fileId: "dining",
      facts: ["Loves pasta."],
      aliases: ["pasta", "takeout", "food", "dining"],
      reason: "stated a food preference",
    },
  },
]);

let handle: Awaited<ReturnType<ReturnType<typeof createMemory>["for"]>> | undefined;

export async function memoryUser() {
  if (handle) return handle;
  const client = new PGlite();
  const db = drizzle(client);
  await ensureMemoryTables(db);
  const memory = createMemory({ db, decision: plugin });
  await memory.users.create({
    id: userId,
    name: "Eve Eval",
    timezone: "UTC",
    email: null,
  });
  handle = await memory.for(userId);
  await handle.decisions.apply({
    action: "store",
    sector: "knowledge/preferences/",
    type: "preference",
    fileId: "dining",
    facts: ["Loves pasta."],
    aliases: ["pasta", "takeout", "food", "dining"],
    reason: "seed for the eve eval",
  });
  return handle;
}

export function lastUserText(messages: unknown): string {
  if (!Array.isArray(messages)) return "";
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!message || typeof message !== "object") continue;
    const record = message as { role?: string; content?: unknown };
    if (record.role && record.role !== "user") continue;
    if (typeof record.content === "string") return record.content;
    if (Array.isArray(record.content)) {
      const text = record.content
        .map((part) => {
          if (typeof part === "string") return part;
          if (part && typeof part === "object" && "text" in part) return String((part as { text: unknown }).text);
          return "";
        })
        .join(" ");
      if (text.trim().length > 0) return text;
    }
  }
  return "";
}
