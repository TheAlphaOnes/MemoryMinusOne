import { MemoryError } from "../errors.js";
import type { MemoryPort, UserRow } from "../port/index.js";

export function createUsers(port: MemoryPort) {
  return {
    async create(input: UserRow): Promise<UserRow> {
      const existing = await port.getUser(input.id);
      if (existing) throw new MemoryError("user_exists");
      await port.insertUser(input);
      return input;
    },
    /**
     * Erases the user: every file, revision, commit, session, todo, profile,
     * vector, and decision, then the user row, in one transaction. This is the
     * one way history rows are removed. It is erasure on request, not a
     * correction, and it leaves nothing of the user behind.
     */
    async delete(userId: string): Promise<void> {
      const existing = await port.getUser(userId);
      if (!existing) throw new MemoryError("unknown_user");
      await port.deleteUser(userId);
    },
    async get(userId: string): Promise<UserRow> {
      const user = await port.getUser(userId);
      if (!user) throw new MemoryError("unknown_user");
      return user;
    },
  };
}
