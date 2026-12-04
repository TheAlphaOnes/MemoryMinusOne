export const memoryCodes = [
  "unknown_user",
  "user_exists",
  "unknown_file",
  "unknown_commit",
  "unknown_todo",
  "unknown_sector",
  "unsupported_dialect",
  "file_exists",
  "invalid_file",
  "broken_link",
  "model_required",
  "embedding_required",
  "plugin_required",
  "invalid_ticket",
  "invalid_dream",
  "invalid_recap",
  "invalid_profile",
  "invalid_todo",
  "invalid_query",
  "invalid_weights",
] as const;

export type MemoryCode = (typeof memoryCodes)[number];

export class MemoryError extends Error {
  readonly code: MemoryCode;

  constructor(code: MemoryCode, message?: string) {
    super(message ?? code);
    this.name = "MemoryError";
    this.code = code;
  }
}

export function isMemoryError(error: unknown): error is MemoryError {
  return error instanceof MemoryError;
}
