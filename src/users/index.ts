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
    async get(userId: string): Promise<UserRow> {
      const user = await port.getUser(userId);
      if (!user) throw new MemoryError("unknown_user");
      return user;
    },
  };
}
