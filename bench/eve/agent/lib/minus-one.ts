import { defineMemoryProvider } from "eve/memory";
import { defineTool } from "eve/tools";
import { z } from "zod";
import { benchMemory, questionFromInput, userFromInput } from "./store";

/**
 * Three ways an agent can use Memory Minus One, chosen with MMO_EVE_MODE:
 *
 * - "tools": only the read-only tools the library ships (user.tools()):
 *   grep (keyword search, ids only), read, list, log, show, sessions. The
 *   model decides when to look and what to read.
 * - "search": the shipped tools plus a search tool over combined search that
 *   returns each hit's text, as an application would add.
 * - "recall": no tools; the top MMO_EVE_TOP memories for the question are
 *   placed in context before the model runs, as Eve's Supermemory and
 *   Upstash providers do.
 */
const mode = (process.env.MMO_EVE_MODE ?? "tools") as "tools" | "search" | "recall";
const top = Number(process.env.MMO_EVE_TOP ?? 20);

type Shipped = Record<string, { description?: string; inputSchema: unknown; execute?: (input: never, options: never) => unknown }>;

async function textOf(user: Awaited<ReturnType<ReturnType<typeof benchMemory>["for"]>>, query: string, limit: number) {
  const hits = await user.search.combined(query, { limit, weights: { lexical: 0.35, embedding: 0.65 } });
  return Promise.all(
    hits.map(async (hit) => {
      const file = await user.files.read(hit.fileId);
      return { id: hit.fileId, score: Number(hit.score.toFixed(3)), text: file.facts.join(" ") };
    }),
  );
}

export function minusOneMemory() {
  return defineMemoryProvider({
    recall: {
      async "turn.started"(ctx) {
        if (mode !== "recall") return null;
        const userId = userFromInput(ctx.turn?.input);
        if (!userId) return null;
        const user = await benchMemory().for(userId);
        // The question as typed. Searching the serialized input object instead
        // filled the query with JSON keys and recalled unrelated memories.
        const question = questionFromInput(ctx.turn?.input);
        if (process.env.MMO_DEBUG_PROMPT) console.error(`RECALL QUERY ${question}`);
        const memories = await textOf(user, question, top);
        return {
          messages: [
            {
              id: "memories",
              content: `Memories from past conversations that may be relevant, best first:\n${memories.map((memory) => `- ${memory.text}`).join("\n")}`,
            },
          ],
        };
      },
    },
    async tools(ctx) {
      if (mode === "recall") return null;
      const userId = userFromInput(ctx.turn?.input);
      if (!userId) return null;
      const user = await benchMemory().for(userId);
      const shipped = user.tools() as unknown as Shipped;
      // Each tool keeps its own input type; the map only needs to hold them.
      const tools: Record<string, unknown> = {};
      for (const [name, tool] of Object.entries(shipped)) {
        // Todos are empty in a benchmark store; leaving them out keeps the tool list honest.
        if (name.startsWith("todo")) continue;
        tools[name] = defineTool({
          description: tool.description ?? name,
          inputSchema: tool.inputSchema as z.ZodType,
          async execute(input: unknown) {
            return tool.execute?.(input as never, { toolCallId: name, messages: [] } as never);
          },
        });
      }
      if (mode === "search") {
        tools.search = defineTool({
          description:
            "Search this user's memory by meaning and keywords. Returns the best matching memories with their text, best first. Use it before answering anything about the user's past.",
          inputSchema: z.object({ query: z.string(), limit: z.number().int().min(1).max(50).optional() }),
          async execute({ query, limit }) {
            return textOf(user, query, limit ?? 20);
          },
        });
      }
      return tools as Record<string, ReturnType<typeof defineTool>>;
    },
  });
}
