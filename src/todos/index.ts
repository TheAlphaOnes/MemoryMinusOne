import { randomBytes } from "node:crypto";
import { MemoryError } from "../errors.js";
import type { MemoryPort } from "../port/index.js";

export function createTodos(port: MemoryPort) {
  return {
    async list(userId: string) {
      const todos = await port.listTodos(userId);
      const pending = todos.filter((todo) => todo.status === "pending");
      const done = todos.filter((todo) => todo.status === "done");
      return [...pending, ...done].map(({ id, owner, title, status }) => ({ id, owner, title, status }));
    },
    async read(userId: string, todoId: string) {
      const todo = await port.readTodo(userId, todoId);
      if (!todo) throw new MemoryError("unknown_todo");
      return todo;
    },
    async add(userId: string, input: { title: string; body?: string; owner: string }) {
      if (input.title.trim().length === 0) throw new MemoryError("invalid_todo");
      const stamp = new Date().toISOString();
      const todo = {
        id: randomBytes(4).toString("hex"),
        title: input.title,
        body: input.body ?? "",
        owner: input.owner,
        status: "pending" as const,
        createdAt: stamp,
        updatedAt: stamp,
      };
      await port.addTodo(userId, todo);
      return todo;
    },
    async complete(userId: string, todoId: string) {
      const todo = await port.completeTodo(userId, todoId, new Date().toISOString());
      if (!todo) throw new MemoryError("unknown_todo");
      return todo;
    },
  };
}
