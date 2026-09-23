import type { createProfile } from "../profile/index.js";
import type { createSessions } from "../sessions/index.js";
import type { createTodos } from "../todos/index.js";

export function createContext(input: {
  profile: ReturnType<typeof createProfile>;
  todos: ReturnType<typeof createTodos>;
  sessions: ReturnType<typeof createSessions>;
}) {
  return {
    async assemble(userId: string, sessionId: string) {
      const profile = await input.profile.get(userId);
      const todos = await input.todos.list(userId);
      const recap = await input.sessions.read(userId, sessionId);
      return {
        identity: profile.identity,
        onePager: profile.onePager,
        todos,
        recap: {
          anchors: recap.anchors,
          openLoops: recap.openLoops,
          identifiers: recap.identifiers,
          completed: recap.completed,
          writtenAt: recap.writtenAt,
        },
        sessionId,
      };
    },
  };
}
