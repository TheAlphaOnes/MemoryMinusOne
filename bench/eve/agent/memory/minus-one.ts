import { defineMemory } from "eve/memory";
import { minusOneMemory } from "../lib/minus-one";

export default defineMemory({
  description: "This user's long-term memory from Memory Minus One: what they said in past conversations.",
  provider: minusOneMemory(),
  // The memory user is chosen per turn inside the provider (see store.ts);
  // Eve's own partition key is not used to find it.
  scope: "bench",
});
