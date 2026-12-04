import { afterAll, describe, expect, it } from "vitest";
import { durableSectors, layaDecisionModel, systemOneDecisionPlugin } from "../src/index.ts";
import { closeAll, setup } from "./harness.ts";

/**
 * Runs laya on a local Ollama server. `pnpm test:laya` runs it; the default
 * suite excludes it. It skips, with the reason, when the server or the model
 * is not there, so it cannot fail for a machine that never pulled laya.
 */
const baseUrl = process.env.OLLAMA_BASE_URL ?? "http://127.0.0.1:11434";

async function availability(): Promise<string | null> {
  try {
    const response = await fetch(`${baseUrl}/api/tags`, { signal: AbortSignal.timeout(3000) });
    const body = (await response.json()) as { models?: Array<{ name: string }> };
    if (!body.models?.some((model) => model.name === layaDecisionModel)) return `ollama pull ${layaDecisionModel}`;
    return null;
  } catch {
    return `no Ollama server at ${baseUrl}`;
  }
}

const missing = await availability();
if (missing) console.warn(`skipping laya live tests: ${missing}`);

afterAll(closeAll);

describe.skipIf(missing !== null)("laya through systemone", () => {
  const plugin = systemOneDecisionPlugin({ baseUrl, minConfidence: 0 });

  // Routes laya answers consistently. Food preferences are not among them:
  // it defers "I love pasta" and files "...tonight" under timeline/daily/.
  it.each([
    ["My sister Priya lives in Berlin", "entities/people/"],
    ["I work at Acme Corp", "entities/orgs/"],
    ["I decided to move to Pune next year", "knowledge/decisions/"],
  ])("files %j under %s", async (text, sector) => {
    const ticket = await plugin.decide({ userId: "ada", source: "turn", text }, { session: null });
    expect(ticket).toMatchObject({ action: "store", sector });
  });

  it("returns tickets the core accepts, end to end through decide and apply", async () => {
    const { user } = await setup();
    const statements = ["My sister Priya lives in Berlin", "I work at Acme Corp", "I decided to move to Pune next year"];
    for (const [index, text] of statements.entries()) {
      const ticket = await user.decisions.decide({ source: "turn", text }, { plugin: systemOneDecisionPlugin({ baseUrl, minConfidence: 0, fileId: () => `s${index}` }) });
      if (ticket.action === "store") {
        expect(Object.keys(durableSectors)).toContain(ticket.sector);
        await user.decisions.apply(ticket);
      }
    }
    expect((await user.search.lexical("Priya"))[0]?.fileId).toBe("s0");
  });
});
