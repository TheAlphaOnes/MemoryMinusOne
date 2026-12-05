import { describe, expect, it } from "vitest";
import { MemoryError, layaDecisionModel, routedSectors, systemOneDecisionPlugin, type DecisionInput } from "../src/index.ts";

type Sent = { url: string; body: Record<string, unknown>; headers: Record<string, string> };

/** A fetch that answers with a fixed body and records what it was sent. */
function server(answer: unknown, init: { status?: number } = {}) {
  const sent: Sent[] = [];
  const fetch = (async (url: string | URL | Request, request?: RequestInit) => {
    sent.push({
      url: String(url),
      body: JSON.parse(String(request?.body)) as Record<string, unknown>,
      headers: (request?.headers ?? {}) as Record<string, string>,
    });
    return new Response(typeof answer === "string" ? answer : JSON.stringify(answer), { status: init.status ?? 200 });
  }) as typeof globalThis.fetch;
  return { fetch, sent };
}

const answer = (action: string, sector: string, confidence = 0.9) => ({
  answers: { action: { type: "choice", choice: action }, sector: { type: "choice", choice: sector, confidence } },
});

const input: DecisionInput = { userId: "ada", source: "turn", text: "I love pasta, get me some tonight" };
const ctx = { session: null };

describe("systemOneDecisionPlugin", () => {
  it("asks laya on the local server by default", async () => {
    const { fetch, sent } = server(answer("store", "preference"));
    await systemOneDecisionPlugin({ fetch }).decide(input, ctx);
    expect(sent[0]?.url).toBe("http://127.0.0.1:11434/v1/systemone");
    expect(sent[0]?.body).toMatchObject({ model: layaDecisionModel, state: input.text });
    expect(Object.keys(sent[0]?.body.questions as object)).toEqual(["action", "sector"]);
  });

  it("sends no credentials to a local server", async () => {
    const { fetch, sent } = server(answer("store", "preference"));
    await systemOneDecisionPlugin({ fetch }).decide(input, ctx);
    expect(sent[0]?.headers.authorization).toBeUndefined();
  });

  it("posts to a hosted endpoint with a bearer key, such as Sarvam Prism", async () => {
    const { fetch, sent } = server(answer("store", "preference"));
    const ticket = await systemOneDecisionPlugin({
      model: "sarvam-prism",
      endpoint: "https://api.sarvam.ai/v2/systemone",
      apiKey: "test-key",
      fetch,
    }).decide(input, ctx);
    expect(sent[0]?.url).toBe("https://api.sarvam.ai/v2/systemone");
    expect(sent[0]?.headers.authorization).toBe("Bearer test-key");
    expect(sent[0]?.body).toMatchObject({ model: "sarvam-prism", state: input.text });
    expect(ticket).toMatchObject({ action: "store", sector: "knowledge/preferences/" });
  });

  it("routes a store into the sector laya chose, with the input as the fact", async () => {
    const { fetch } = server(answer("store", "preference", 0.6));
    const ticket = await systemOneDecisionPlugin({ fetch, baseUrl: "http://ollama:11434/" }).decide(input, ctx);
    expect(ticket).toMatchObject({
      action: "store",
      sector: "knowledge/preferences/",
      fileId: "i-love-pasta-get-me-some",
      facts: [input.text],
    });
  });

  it("uses the caller's file id and facts", async () => {
    const { fetch } = server(answer("store", "person"));
    const ticket = await systemOneDecisionPlugin({ fetch, fileId: () => "d1-3", facts: () => ["Caroline: hi"] }).decide(input, ctx);
    expect(ticket).toMatchObject({ sector: "entities/people/", fileId: "d1-3", facts: ["Caroline: hi"] });
  });

  it("defers below the confidence floor, and passes drop and defer through", async () => {
    expect((await systemOneDecisionPlugin({ fetch: server(answer("store", "fact", 0.1)).fetch }).decide(input, ctx)).action).toBe("defer");
    expect((await systemOneDecisionPlugin({ fetch: server(answer("drop", "fact")).fetch }).decide(input, ctx)).action).toBe("drop");
    expect((await systemOneDecisionPlugin({ fetch: server(answer("defer", "fact")).fetch }).decide(input, ctx)).action).toBe("defer");
  });

  it("turns a correction into a correct ticket only when it has a target", async () => {
    const { fetch } = server(answer("correct", "preference"));
    expect(await systemOneDecisionPlugin({ fetch, supersedes: () => "dining" }).decide(input, ctx)).toMatchObject({
      action: "correct",
      supersedes: "dining",
    });
    expect((await systemOneDecisionPlugin({ fetch }).decide(input, ctx)).action).toBe("defer");
    expect(await systemOneDecisionPlugin({ fetch, correctionWithoutTarget: "store" }).decide(input, ctx)).toMatchObject({
      action: "store",
      sector: "knowledge/preferences/",
    });
  });

  it("refuses an answer of the wrong shape or an unknown sector", async () => {
    await expect(systemOneDecisionPlugin({ fetch: server({ answers: {} }).fetch }).decide(input, ctx)).rejects.toMatchObject({
      code: "invalid_ticket",
    });
    await expect(systemOneDecisionPlugin({ fetch: server("not json").fetch }).decide(input, ctx)).rejects.toMatchObject({
      code: "invalid_ticket",
    });
    await expect(systemOneDecisionPlugin({ fetch: server(answer("store", "recipes")).fetch }).decide(input, ctx)).rejects.toMatchObject({
      code: "unknown_sector",
    });
  });

  it("reports a server error and an unreachable server as transport failures, not tickets", async () => {
    const failing = systemOneDecisionPlugin({ fetch: server("model not found", { status: 404 }).fetch });
    await expect(failing.decide(input, ctx)).rejects.toThrow("returned 404: model not found");
    const down = systemOneDecisionPlugin({
      fetch: (async () => {
        throw new TypeError("fetch failed");
      }) as typeof fetch,
    });
    const error = await down.decide(input, ctx).catch((caught: unknown) => caught);
    expect(error).not.toBeInstanceOf(MemoryError);
    expect(error).toMatchObject({ message: expect.stringContaining("127.0.0.1:11434"), cause: expect.any(TypeError) });
  });

  it("offers every durable sector but the timeline ones by default", async () => {
    const { fetch, sent } = server(answer("store", "preference"));
    await systemOneDecisionPlugin({ fetch }).decide(input, ctx);
    const offered = Object.keys((sent[0]?.body.questions as { sector: { criteria: object } }).sector.criteria);
    expect(offered).toEqual(["person", "organization", "fact", "preference", "decision", "conversation", "active_work", "done_work"]);
    expect(routedSectors).not.toContain("timeline/daily/");
    expect(routedSectors).toHaveLength(8);
  });

  it("offers the sectors the caller names, and refuses a choice it did not offer", async () => {
    const { fetch, sent } = server(answer("store", "daily"));
    const ticket = await systemOneDecisionPlugin({ fetch, sectors: ["timeline/daily/", "knowledge/preferences/"] }).decide(input, ctx);
    expect(Object.keys((sent[0]?.body.questions as { sector: { criteria: object } }).sector.criteria)).toEqual(["preference", "daily"]);
    expect(ticket).toMatchObject({ sector: "timeline/daily/" });
    await expect(systemOneDecisionPlugin({ fetch: server(answer("store", "daily")).fetch }).decide(input, ctx)).rejects.toMatchObject({
      code: "unknown_sector",
    });
  });

  it("refuses an empty or unknown sector list when it is built", () => {
    expect(() => systemOneDecisionPlugin({ sectors: [] })).toThrow(expect.objectContaining({ code: "unknown_sector" }));
    expect(() => systemOneDecisionPlugin({ sectors: ["sessions/" as never] })).toThrow(expect.objectContaining({ code: "unknown_sector" }));
  });
});

describe("systemOneDecisionPlugin against a busy server", () => {
  /** Answers each call with the next status in the list, then with a valid answer. */
  function busy(statuses: number[], retryAfter?: string) {
    let calls = 0;
    const fetch = (async () => {
      const status = statuses[calls];
      calls += 1;
      if (status !== undefined) {
        return new Response(JSON.stringify({ error: { message: "Rate limit exceeded" } }), {
          status,
          headers: retryAfter ? { "retry-after": retryAfter } : {},
        });
      }
      return new Response(JSON.stringify(answer("store", "preference")));
    }) as typeof globalThis.fetch;
    return { fetch, calls: () => calls };
  }

  it("retries a rate limit and a server error, then answers", async () => {
    const server = busy([429, 503]);
    const ticket = await systemOneDecisionPlugin({ fetch: server.fetch, retryDelayMs: 1 }).decide(input, ctx);
    expect(ticket).toMatchObject({ action: "store", sector: "knowledge/preferences/" });
    expect(server.calls()).toBe(3);
  });

  it("waits as long as Retry-After says", async () => {
    const server = busy([429], "0.05");
    const started = Date.now();
    await systemOneDecisionPlugin({ fetch: server.fetch, retryDelayMs: 1 }).decide(input, ctx);
    expect(Date.now() - started).toBeGreaterThanOrEqual(45);
  });

  it("gives up after its retries and reports the status", async () => {
    const server = busy([429, 429, 429]);
    await expect(systemOneDecisionPlugin({ fetch: server.fetch, retries: 2, retryDelayMs: 1 }).decide(input, ctx)).rejects.toThrow(/429/);
    expect(server.calls()).toBe(3);
  });

  it("does not retry a request the server refuses", async () => {
    const server = busy([400]);
    await expect(systemOneDecisionPlugin({ fetch: server.fetch, retryDelayMs: 1 }).decide(input, ctx)).rejects.toThrow(/400/);
    expect(server.calls()).toBe(1);
  });
});
