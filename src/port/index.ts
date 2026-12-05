export type Actor = "decision" | "dream" | "developer";

export type FileRevision = {
  revisionId: string;
  commitId: string;
  committedAt: string;
  fileId: string;
  path: string;
  kind: string;
  aliases: string[];
  facts: string[];
  links: string[];
  removed: boolean;
};

export type CommitRow = {
  id: string;
  parentId: string | null;
  actor: Actor;
  message: string;
  createdAt: string;
  fileIds: string[];
};

export type CommitFile = {
  fileId: string;
  path: string;
  kind: string;
  aliases: string[];
  facts: string[];
  links: string[];
  removed: boolean;
};

export type UserRow = {
  id: string;
  name: string | null;
  timezone: string | null;
  email: string | null;
};

export type SessionRow = {
  sessionId: string;
  openedAt: string;
  writtenAt: string | null;
  fromMessageId: string | null;
  toMessageId: string | null;
  anchors: string[];
  openLoops: string[];
  identifiers: string[];
  completed: string[];
};

/** One message of a chat as the application handed it to compact. */
export type TranscriptMessage = { id?: string; role: string; content: string };

export type CommitDecision = { action: string; reason: string; ticket: unknown; createdAt: string };

export type TodoRow = {
  id: string;
  title: string;
  body: string;
  owner: string;
  status: "pending" | "done";
  createdAt: string;
  updatedAt: string;
};

export type ProfileRow = {
  life: string | null;
  autonomy: string | null;
  voice: string | null;
  generatedAt: string | null;
};

export type EmbeddingRow = {
  fileId: string;
  modelId: string;
  revisionKey: string;
  vector: number[];
};

export interface MemoryPort {
  insertUser(input: UserRow): Promise<void>;
  getUser(userId: string): Promise<UserRow | null>;
  /** Removes every row the user owns, in every mmo_ table, in one transaction. */
  deleteUser(userId: string): Promise<void>;
  updateIdentity(userId: string, input: { name: string | null; timezone: string | null; email: string | null }): Promise<void>;
  commit(input: {
    userId: string;
    actor: Actor;
    message: string;
    files: CommitFile[];
    /** The decision this commit carries out, written in the same transaction. */
    decision?: CommitDecision;
  }): Promise<{ commitId: string; parentId: string | null }>;
  log(userId: string): Promise<CommitRow[]>;
  getCommit(userId: string, commitId: string): Promise<CommitRow | null>;
  revisionsInCommit(userId: string, commitId: string): Promise<FileRevision[]>;
  headFiles(userId: string): Promise<FileRevision[]>;
  headFile(userId: string, fileId: string): Promise<FileRevision | null>;
  fileAsOf(userId: string, commitId: string, fileId: string): Promise<FileRevision | null>;
  writeSession(
    userId: string,
    sessionId: string,
    recap: Omit<SessionRow, "sessionId" | "openedAt"> & { openedAt?: string; transcript: TranscriptMessage[] },
  ): Promise<void>;
  readSession(userId: string, sessionId: string): Promise<SessionRow | null>;
  /** Newest first, by when the chat began. Never includes transcripts. */
  listSessions(userId: string): Promise<SessionRow[]>;
  readTranscript(userId: string, sessionId: string): Promise<TranscriptMessage[] | null>;
  addTodo(userId: string, todo: TodoRow): Promise<void>;
  listTodos(userId: string): Promise<TodoRow[]>;
  readTodo(userId: string, todoId: string): Promise<TodoRow | null>;
  completeTodo(userId: string, todoId: string, updatedAt: string): Promise<TodoRow | null>;
  getProfile(userId: string): Promise<ProfileRow | null>;
  setProfile(userId: string, profile: ProfileRow): Promise<void>;
  /** Stores vectors in batches, each batch one transaction, so a large first embedding pass is a few disk syncs, not one per file. */
  upsertEmbeddings(userId: string, rows: EmbeddingRow[]): Promise<void>;
  /** Which file revisions have a vector for this model. No vectors, so it stays small at any size. */
  listEmbeddingKeys(userId: string, modelId: string): Promise<Array<{ fileId: string; revisionKey: string }>>;
  /**
   * One page of vectors, in file id order, after the file id given (null for
   * the first page). Search reads vectors a page at a time so one user's
   * memory never has to fit in the process at once.
   */
  scanEmbeddings(userId: string, modelId: string, after: string | null, limit: number): Promise<EmbeddingRow[]>;
  insertDecision(input: {
    userId: string;
    action: string;
    reason: string;
    ticket: unknown;
    commitId: string | null;
    createdAt: string;
  }): Promise<void>;
}
