import { defineAgent } from "eve";
import { mockModel } from "eve/evals";

// Memory Minus One search is keyword-only: an alias or a token in the facts.
// A real model turns a question into a keyword before it greps, so the fixture
// does the same instead of sending the whole sentence to the tool.
const keywords = ["pasta", "takeout", "food", "dining"];

function grepQuery(message: string): string {
  const lower = message.toLowerCase();
  return keywords.find((word) => lower.includes(word)) ?? message;
}

export default defineAgent({
  defaultTools: false,
  modelContextWindowTokens: 128_000,
  build: {
    externalDependencies: ["drizzle-orm", "@electric-sql/pglite"],
  },
  model: mockModel({
    modelId: "memory-script",
    provider: "fixtures",
    respond: ({ lastUserMessage, toolResults, tools }) => {
      const grep = tools.find((tool) => tool.name.endsWith("grep") || tool.name === "grep");
      if (toolResults.length === 0 && grep) {
        return {
          toolCalls: [{ name: grep.name, input: { query: grepQuery(lastUserMessage ?? "pasta") } }],
        };
      }
      const blob = JSON.stringify(toolResults).toLowerCase();
      if (blob.includes("pasta") || blob.includes("dining")) {
        return "You like pasta.";
      }
      return "I do not have a food preference stored.";
    },
  }),
});
