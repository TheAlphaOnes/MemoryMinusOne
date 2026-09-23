import { defineMemory } from "eve/memory";
import { minusOneMemory } from "../lib/minus-one";

export default defineMemory({
  description: "Durable user memory from Memory Minus One: files, aliases, and keyword search.",
  provider: minusOneMemory(),
  scope: () => "eve-eval",
});
