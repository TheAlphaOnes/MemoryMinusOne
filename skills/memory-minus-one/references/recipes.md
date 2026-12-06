# Recipes

All recipes assume this setup:

```ts
import { createMemory, ensureMemoryTables, llmDecisionPlugin, MemoryError } from "memory-minus-one";

await ensureMemoryTables(db);
const memory = createMemory({
  db,
  decision: llmDecisionPlugin(),
  models: { language: chatModel, embedding: embeddingModel },
});
const user = await memory.for(userId);
```

`chatModel` and `embeddingModel` are AI SDK models you create from your provider package.

## 1. Chat agent that recalls and stores each turn

```ts
import { generateText } from "ai";

export async function reply(userId: string, sessionId: string, messages: { id: string; role: "user" | "assistant"; content: string }[]) {
  const user = await memory.for(userId);
  const latest = messages[messages.length - 1]!;

  const packet = await user.context.assemble({ sessionId });
  const hits = await user.search.combined(latest.content, { limit: 5, includeUnreliable: false });
  const recalled = await Promise.all(hits.map((hit) => user.files.read(hit.fileId)));

  const { text } = await generateText({
    model: chatModel,
    system: [
      "You are a personal assistant.",
      `Profile and open items:\n${JSON.stringify(packet)}`,
      `Relevant memory:\n${recalled.map((file) => file.markdown).join("\n")}`,
    ].join("\n\n"),
    messages: messages.map(({ role, content }) => ({ role, content })),
  });

  // Store after answering. screen is free; decide costs a model call.
  if (user.decisions.screen(latest.content).keep) {
    const ticket = await user.decisions.decide({ source: "turn", text: latest.content, sessionId });
    await user.decisions.apply(ticket); // drop and defer write nothing
  }
  return text;
}
```

If the `store` ticket names an id that already exists, `apply` throws `file_exists`; see recipe 3.

## 2. Agent that reads memory through tools

```ts
import { generateText, stepCountIs } from "ai";

const packet = await user.context.assemble({ sessionId });
const result = await generateText({
  model: chatModel,
  system: `You can look things up in the user's memory with your tools. Known so far:\n${JSON.stringify(packet)}`,
  prompt: "What does Ada usually order for dinner?",
  tools: user.tools(), // list, read, grep, log, show, diff, todo_*, sessions, and search (embedding model set)
  stopWhen: stepCountIs(6),
});
```

The tools cannot write. Writing stays in your code (recipe 1). If you want `search.embedding` alone or other weights, wrap it in your own `tool({ ... })` from `ai`.

## 3. Correct a fact and show why

```ts
async function fix(user: Awaited<ReturnType<typeof memory.for>>, fileId: string, facts: string[], reason: string) {
  try {
    await user.decisions.apply({ action: "correct", supersedes: fileId, facts, reason });
  } catch (error) {
    if (error instanceof MemoryError && error.code === "unknown_file") {
      return null; // nothing to correct; store instead
    }
    throw error;
  }
  const [latest] = await user.history.log();
  return user.history.diff(latest!.id);
}

const change = await fix(user, "dining", ["Vegetarian since 2026-11."], "user said they went vegetarian");
// change.changes[0].before.facts -> the old wording
// change.changes[0].after.facts  -> the new wording
// change.commit.message          -> the reason
```

`facts` replaces the whole list, so include facts you want to keep. `files.read` now returns only the new text; the old text is reachable only through `history`.

## 4. Inspect what the agent knew and when

```ts
const commits = await user.history.log();
for (const commit of commits.slice(0, 10)) {
  console.log(commit.createdAt, commit.actor, commit.message, commit.fileIds);
}

// The file as it was before the latest commit that touched it
const touching = commits.find((commit) => commit.fileIds.includes("dining"));
if (touching?.parentId) {
  const before = await user.history.show(touching.parentId, "dining"); // unknown_file if it did not exist yet
  console.log(before.files[0]?.markdown);
}
```

To revert, call `decisions.apply` with a `correct` ticket carrying the old facts; the revert is itself a commit.

## 5. Fold a finished chat into a recap

```ts
await user.sessions.compact({
  sessionId,
  messages: messages.map(({ id, role, content }) => ({ id, role, content })),
  startedAt: new Date().toISOString(),
});
const recap = await user.sessions.read(sessionId); // anchors, openLoops, identifiers, completed
```

The recap is stored under `sessions/` and is flagged `reliable: false`. It is not a commit and never becomes a durable fact by itself. Compacting again with the same message ids does not duplicate the transcript.

## 6. Nightly dream and profile refresh

```ts
// Run from your own scheduler (cron, queue). The library has no timers.
export async function nightly(userIds: string[]) {
  for (const id of userIds) {
    const user = await memory.for(id);
    try {
      const { committed, rejected } = await user.dream({ mode: "light", refreshProfile: true });
      console.log(id, { committed: committed.length, rejected: rejected.map((r) => r.code) });
    } catch (error) {
      if (error instanceof MemoryError && error.code === "invalid_dream") continue; // nothing was written
      throw error;
    }
  }
}
```

Use `light` nightly (changed files only), `standard` or `deep` less often. Each operation is its own commit with the model's reason as the message, so `history.log()` shows exactly what the dream changed.
