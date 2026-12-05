import { MemoryError } from "../errors.js";
import type { LanguageModel } from "../model.js";
import { askJson } from "../model.js";
import type { MemoryPort } from "../port/index.js";

export type ChatMessage = { id?: string; role: string; content: string };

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
      });
      return this.read(userId, input.sessionId);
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
