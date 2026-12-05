import { afterAll, describe, expect, it } from "vitest";
import { screenText } from "../src/utilities/index.ts";
import { facts } from "../bench/dataset.ts";
import { closeAll, setup } from "./harness.ts";

afterAll(closeAll);

const smallTalk = [
  "ok", "Okay!", "ok thanks", "Thanks!", "thank you so much", "haha nice", "lol", "Sure, see ya. Bye!",
  "hmm", "yes", "nope", "cool cool", "Got it", "sounds good", "good morning", "gn", "👍", "...", "",
];

const memories = [
  ...facts.flatMap((fact) => fact.facts),
  "I love pasta, get me some tonight", "I hate cilantro", "My sister Priya lives in Berlin", "I work at Acme Corp",
  "I decided to move to Pune next year", "Called mom on Tuesday about the trip", "My passport expires in 2029",
  "The gate code is 4521", "No onions please", "I'm allergic to peanuts", "Raj", "मुझे चाय पसंद है", "Good news: I got the job!",
];

describe("screen", () => {
  it("turns away messages that hold nothing to remember", () => {
    for (const text of smallTalk) expect(screenText(text), text).toMatchObject({ keep: false });
    expect(screenText("   ")).toEqual({ keep: false, reason: "empty" });
    expect(screenText("👍🎉")).toEqual({ keep: false, reason: "empty" });
    expect(screenText("ok thanks")).toEqual({ keep: false, reason: "no_content" });
  });

  it("keeps every message with a content word, in any language", () => {
    for (const text of memories) expect(screenText(text), text).toEqual({ keep: true });
  });

  it("is on the user surface and writes nothing", async () => {
    const { user } = await setup();
    expect(user.decisions.screen("thanks!")).toEqual({ keep: false, reason: "no_content" });
    expect(user.decisions.screen("I love pasta")).toEqual({ keep: true });
    expect(await user.history.log()).toEqual([]);
  });
});
