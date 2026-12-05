import { boolean, jsonb, pgTable, primaryKey, text, timestamp } from "drizzle-orm/pg-core";

const at = (name: string) => timestamp(name, { withTimezone: true, mode: "string" });

export const mmoUser = pgTable("mmo_user", {
  id: text("id").primaryKey(),
  name: text("name"),
  timezone: text("timezone"),
  email: text("email"),
  headCommitId: text("head_commit_id"),
});

export const mmoCommit = pgTable("mmo_commit", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull(),
  parentId: text("parent_id"),
  actor: text("actor").notNull(),
  message: text("message").notNull(),
  createdAt: at("created_at").notNull(),
});

export const mmoFileRevision = pgTable("mmo_file_revision", {
  revisionId: text("revision_id").primaryKey(),
  commitId: text("commit_id").notNull(),
  userId: text("user_id").notNull(),
  fileId: text("file_id").notNull(),
  path: text("path").notNull(),
  kind: text("kind").notNull(),
  aliases: jsonb("aliases").$type<string[]>().notNull(),
  facts: jsonb("facts").$type<string[]>().notNull(),
  links: jsonb("links").$type<string[]>().notNull(),
  removed: boolean("removed").notNull(),
});

export const mmoHead = pgTable(
  "mmo_head",
  {
    userId: text("user_id").notNull(),
    fileId: text("file_id").notNull(),
    revisionId: text("revision_id").notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.fileId] })],
);

export const mmoSessionRecap = pgTable(
  "mmo_session_recap",
  {
    userId: text("user_id").notNull(),
    sessionId: text("session_id").notNull(),
    openedAt: at("opened_at").notNull(),
    writtenAt: at("written_at"),
    fromMessageId: text("from_message_id"),
    toMessageId: text("to_message_id"),
    anchors: jsonb("anchors").$type<string[]>().notNull(),
    openLoops: jsonb("open_loops").$type<string[]>().notNull(),
    identifiers: jsonb("identifiers").$type<string[]>().notNull(),
    completed: jsonb("completed").$type<string[]>().notNull(),
    transcript: jsonb("transcript").$type<Array<{ id?: string; role: string; content: string }>>().notNull().default([]),
  },
  (table) => [primaryKey({ columns: [table.userId, table.sessionId] })],
);

export const mmoTodo = pgTable(
  "mmo_todo",
  {
    userId: text("user_id").notNull(),
    id: text("id").notNull(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    owner: text("owner").notNull(),
    status: text("status").notNull(),
    createdAt: at("created_at").notNull(),
    updatedAt: at("updated_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.id] })],
);

export const mmoProfile = pgTable("mmo_profile", {
  userId: text("user_id").primaryKey(),
  life: text("life"),
  autonomy: text("autonomy"),
  voice: text("voice"),
  generatedAt: at("generated_at"),
});

export const mmoEmbedding = pgTable(
  "mmo_embedding",
  {
    userId: text("user_id").notNull(),
    fileId: text("file_id").notNull(),
    modelId: text("model_id").notNull(),
    revisionKey: text("revision_key").notNull(),
    vector: jsonb("vector").$type<number[]>().notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.fileId, table.modelId] })],
);

export const mmoDecision = pgTable("mmo_decision", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull(),
  action: text("action").notNull(),
  reason: text("reason").notNull(),
  ticket: jsonb("ticket").notNull(),
  commitId: text("commit_id"),
  createdAt: at("created_at").notNull(),
});

export const memoryTables = {
  mmoUser,
  mmoCommit,
  mmoFileRevision,
  mmoHead,
  mmoSessionRecap,
  mmoTodo,
  mmoProfile,
  mmoEmbedding,
  mmoDecision,
};
