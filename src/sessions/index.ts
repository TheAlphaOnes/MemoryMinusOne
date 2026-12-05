import { MemoryError } from "../errors.js";
import type { LanguageModel } from "../model.js";
import { askJson } from "../model.js";
import type { MemoryPort, TranscriptMessage } from "../port/index.js";

export type ChatMessage = TranscriptMessage;

/**
 * Add the messages a compaction was handed to what the session already holds.
 * A message whose id is already stored is skipped, so compacting the whole
 * chat again, or an overlapping tail, does not repeat it. A message without an
 * id cannot be recognised later, so it is always added: give messages ids when
 * the same chat is compacted more than once.
 */
function mergeTranscript(stored: TranscriptMessage[], incoming: ChatMessage[]): TranscriptMessage[] {
  const seen = new Set(stored.flatMap((message) => (message.id ? [message.id] : [])));
  const merged = [...stored];
  for (const message of incoming) {
    if (message.id && seen.has(message.id)) continue;
    if (message.id) seen.add(message.id);
    merged.push(message.id ? { id: message.id, role: message.role, content: message.content } : { role: message.role, content: message.content });
  }
  return merged;
}

/** The most messages one transcript read returns, so a long chat cannot flood a context window. */
export const transcriptPageLimit = 200;

function asStrings(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) return null;
  return value as string[];
}

export function createSessions(port: MemoryPort) {
  return {
    async compact(
      userId: string,
      input: {
        sessionId: string;
        messages: ChatMessage[];
        model?: LanguageModel;
        fromMessageId?: string;
        toMessageId?: string;
        startedAt?: string;
      },
    ) {
      if (!input.model) throw new MemoryError("model_required");
      const raw = await askJson(
        input.model,
        [
          "Summarize this conversation as JSON with string arrays: anchors, openLoops, identifiers, completed.",
          "Keep identifiers verbatim.",
          JSON.stringify(input.messages),
        ].join("\n"),
        "invalid_recap",
      );
      if (!raw || typeof raw !== "object") throw new MemoryError("invalid_recap");
      const record = raw as Record<string, unknown>;
      const anchors = asStrings(record.anchors);
      const openLoops = asStrings(record.openLoops);
      const identifiers = asStrings(record.identifiers);
      const completed = asStrings(record.completed);
      if (!anchors || !openLoops || !identifiers || !completed) throw new MemoryError("invalid_recap");
      const previous = await port.readSession(userId, input.sessionId);
      const stored = (await port.readTranscript(userId, input.sessionId)) ?? [];
      await port.writeSession(userId, input.sessionId, {
        // A session is created by its first compaction. When the chat began is
        // the caller's to say; without it, the first compaction stands in.
        openedAt: previous?.openedAt ?? input.startedAt,
        writtenAt: new Date().toISOString(),
        fromMessageId: input.fromMessageId ?? input.messages.find((message) => message.id)?.id ?? null,
        toMessageId: input.toMessageId ?? [...input.messages].reverse().find((message) => message.id)?.id ?? null,
        anchors,
        openLoops,
        identifiers,
        completed,
        transcript: mergeTranscript(stored, input.messages),
      });
      return this.read(userId, input.sessionId);
    },
    /** Past chats, newest first: when each began, when it was last compacted, and what it hung on. */
    async list(userId: string) {
      return (await port.listSessions(userId)).map((session) => ({
        sessionId: session.sessionId,
        openedAt: session.openedAt,
        writtenAt: session.writtenAt,
        anchors: session.anchors,
      }));
    },
    /** The chat's messages as compaction received them, a page at a time. */
    async transcript(userId: string, sessionId: string, options?: { offset?: number; limit?: number }) {
      const offset = Math.max(0, Math.floor(options?.offset ?? 0));
      const limit = Math.min(transcriptPageLimit, Math.max(1, Math.floor(options?.limit ?? 50)));
      const messages = (await port.readTranscript(userId, sessionId)) ?? [];
      return { sessionId, total: messages.length, offset, messages: messages.slice(offset, offset + limit) };
    },
    async read(userId: string, sessionId: string) {
      const session = await port.readSession(userId, sessionId);
      if (!session) {
        return {
          sessionId,
          openedAt: null as string | null,
          writtenAt: null as string | null,
          fromMessageId: null as string | null,
          toMessageId: null as string | null,
          anchors: [] as string[],
          openLoops: [] as string[],
          identifiers: [] as string[],
          completed: [] as string[],
        };
      }
      return session;
    },
  };
}
