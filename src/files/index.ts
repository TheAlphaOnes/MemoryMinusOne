import { MemoryError } from "../errors.js";
import type { MemoryPort } from "../port/index.js";
import { durableSectors, normalizeSector, renderMarkdown, sessionSector } from "../utilities/index.js";

export type ListedFile = {
  type: "file";
  id: string;
  path: string;
  kind: string;
  reliable: boolean;
};

export type ListedDirectory = { type: "directory"; path: string };

export function createFiles(port: MemoryPort) {
  return {
    async list(userId: string, path?: string): Promise<Array<ListedDirectory | ListedFile>> {
      const heads = await port.headFiles(userId);
      const sessions = await port.listSessions(userId);
      const sessionFiles: ListedFile[] = sessions.map((session) => ({
        type: "file",
        id: session.sessionId,
        path: sessionSector,
        kind: "session",
        reliable: false,
      }));
      const durable: ListedFile[] = heads
        .filter((file) => !file.removed)
        .map((file) => ({
          type: "file",
          id: file.fileId,
          path: file.path,
          kind: file.kind,
          reliable: true,
        }));
      const wanted = path === undefined ? "" : normalizeSector(path);
      if (wanted.length === 0) {
        const directories: ListedDirectory[] = [...Object.keys(durableSectors), sessionSector].map((sector) => ({
          type: "directory",
          path: sector,
        }));
        return [...directories, ...durable, ...sessionFiles];
      }
      return [...durable, ...sessionFiles].filter((file) => file.path === wanted);
    },
    async read(userId: string, fileId: string) {
      const head = await port.headFile(userId, fileId);
      if (head && !head.removed) {
        return {
          id: head.fileId,
          path: head.path,
          kind: head.kind,
          aliases: head.aliases,
          facts: head.facts,
          links: head.links,
          reliable: true,
          markdown: renderMarkdown({
            id: head.fileId,
            kind: head.kind,
            aliases: head.aliases,
            facts: head.facts,
            links: head.links,
          }),
        };
      }
      const session = await port.readSession(userId, fileId);
      if (!session) throw new MemoryError("unknown_file");
      const facts = [...session.anchors, ...session.openLoops, ...session.identifiers, ...session.completed];
      return {
        id: session.sessionId,
        path: sessionSector,
        kind: "session",
        aliases: [],
        facts,
        links: [],
        reliable: false,
        markdown: renderMarkdown({ id: session.sessionId, kind: "session", aliases: [], facts, links: [] }),
      };
    },
  };
}
