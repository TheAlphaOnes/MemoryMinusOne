import { defineMemoryProvider } from "eve/memory";
import { defineTool } from "eve/tools";
import { z } from "zod";
import { lastUserText, memoryUser } from "./store";

export function minusOneMemory() {
  return defineMemoryProvider({
    recall: {
      async "turn.started"(ctx) {
        const user = await memoryUser();
        await user.sessions.open({ sessionId: ctx.session.id });
        const query = lastUserText(ctx.turn.input) || lastUserText(ctx.messages);
        const hits = query.length > 0 ? await user.search.lexical(query, { limit: 5 }) : [];
        const packet = await user.context.assemble({ sessionId: ctx.session.id });
        const files = [];
        for (const hit of hits) {
          const file = await user.files.read(hit.fileId);
          files.push({
            id: file.id,
            section: hit.section,
            reliable: hit.reliable,
            markdown: file.markdown,
          });
        }
        return {
          messages: [
            {
              id: "context",
              content: JSON.stringify({ identity: packet.identity, onePager: packet.onePager, recap: packet.recap, hits: files }),
            },
          ],
        };
      },
    },
    capture: {
      async "turn.completed"(ctx) {
        const text = lastUserText(ctx.turn?.input) || lastUserText(ctx.messages);
        if (text.length === 0) return;
        const user = await memoryUser();
        await user.sessions.open({ sessionId: ctx.session.id });
        const ticket = await user.decisions.decide({
          source: "turn",
          text,
          sessionId: ctx.session.id,
        });
        await user.decisions.apply(ticket);
      },
    },
    async tools() {
      return {
        grep: defineTool({
          description: "Keyword search over this user's memory files. Returns section and reliability.",
          inputSchema: z.object({ query: z.string(), limit: z.number().optional() }),
          async execute({ query, limit }) {
            const user = await memoryUser();
            return user.search.lexical(query, { limit });
          },
        }),
        read: defineTool({
          description: "Read one memory file as markdown.",
          inputSchema: z.object({ id: z.string() }),
          async execute({ id }) {
            const user = await memoryUser();
            return user.files.read(id);
          },
        }),
        list: defineTool({
          description: "List a directory in the memory tree.",
          inputSchema: z.object({ path: z.string().optional() }),
          async execute({ path }) {
            const user = await memoryUser();
            return user.files.list(path);
          },
        }),
      };
    },
  });
}
