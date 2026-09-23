import { MemoryError } from "../errors.js";
import type { LanguageModel } from "../model.js";
import { askJson } from "../model.js";
import type { MemoryPort } from "../port/index.js";
import { renderMarkdown } from "../utilities/index.js";

export function createProfile(port: MemoryPort) {
  return {
    async get(userId: string) {
      const user = await port.getUser(userId);
      if (!user) throw new MemoryError("unknown_user");
      const page = await port.getProfile(userId);
      return {
        identity: { name: user.name, timezone: user.timezone, email: user.email },
        onePager: {
          life: page?.life ?? null,
          autonomy: page?.autonomy ?? null,
          voice: page?.voice ?? null,
          generatedAt: page?.generatedAt ?? null,
        },
      };
    },
    async setIdentity(userId: string, input: { name: string | null; timezone: string | null; email: string | null }) {
      await port.updateIdentity(userId, input);
      return this.get(userId);
    },
    async refresh(userId: string, options: { model?: LanguageModel }) {
      if (!options.model) throw new MemoryError("model_required");
      const previous = await port.getProfile(userId);
      const files = (await port.headFiles(userId)).filter((file) => !file.removed);
      let raw: unknown;
      try {
        raw = await askJson(
          options.model,
          [
            "Write a JSON object with string fields life, autonomy, and voice.",
            "life is circumstances and relevant people or work.",
            "autonomy is when the assistant should act or ask.",
            "voice is how to talk to this user.",
            "Use only the files below. Do not use conversation summaries.",
            files
              .map((file) =>
                renderMarkdown({
                  id: file.fileId,
                  kind: file.kind,
                  aliases: file.aliases,
                  facts: file.facts,
                  links: file.links,
                }),
              )
              .join("\n\n"),
          ].join("\n"),
        );
      } catch (error) {
        if (error instanceof MemoryError) throw new MemoryError("invalid_profile");
        throw error;
      }
      if (!raw || typeof raw !== "object") throw new MemoryError("invalid_profile");
      const record = raw as Record<string, unknown>;
      if (typeof record.life !== "string" || typeof record.autonomy !== "string" || typeof record.voice !== "string") {
        throw new MemoryError("invalid_profile");
      }
      const next = {
        life: record.life,
        autonomy: record.autonomy,
        voice: record.voice,
        generatedAt: new Date().toISOString(),
      };
      try {
        await port.setProfile(userId, next);
      } catch {
        if (previous) await port.setProfile(userId, previous);
        throw new MemoryError("invalid_profile");
      }
      return this.get(userId);
    },
  };
}
