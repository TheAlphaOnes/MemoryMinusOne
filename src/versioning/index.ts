import { MemoryError } from "../errors.js";
import type { Actor, CommitFile, CommitRow, FileRevision, MemoryPort } from "../port/index.js";
import { renderMarkdown } from "../utilities/index.js";

export type FileView = {
  id: string;
  path: string;
  kind: string;
  aliases: string[];
  facts: string[];
  links: string[];
  removed: boolean;
  markdown: string;
};

function view(file: FileRevision | CommitFile): FileView {
  return {
    id: file.fileId,
    path: file.path,
    kind: file.kind,
    aliases: file.aliases,
    facts: file.facts,
    links: file.links,
    removed: file.removed,
    markdown: file.removed
      ? ""
      : renderMarkdown({
          id: file.fileId,
          kind: file.kind,
          aliases: file.aliases,
          facts: file.facts,
          links: file.links,
        }),
  };
}

export function createVersioning(port: MemoryPort) {
  return {
    async commit(input: { userId: string; actor: Actor; message: string; files: CommitFile[] }) {
      for (const file of input.files) {
        if (file.removed) continue;
        for (const link of file.links) {
          const createdHere = input.files.some((other) => other.fileId === link && !other.removed);
          const exists = await port.headFile(input.userId, link);
          if (!createdHere && !exists) throw new MemoryError("broken_link");
        }
      }
      return port.commit(input);
    },
    async log(userId: string): Promise<CommitRow[]> {
      return port.log(userId);
    },
    async show(userId: string, commitId: string, fileId?: string) {
      const commit = await port.getCommit(userId, commitId);
      if (!commit) throw new MemoryError("unknown_commit");
      if (!fileId) {
        const revisions = await port.revisionsInCommit(userId, commitId);
        return { commit, files: revisions.map(view) };
      }
      const file = await port.fileAsOf(userId, commitId, fileId);
      if (!file || file.removed) throw new MemoryError("unknown_file");
      return { commit, files: [view(file)] };
    },
    async diff(userId: string, commitId: string) {
      const commit = await port.getCommit(userId, commitId);
      if (!commit) throw new MemoryError("unknown_commit");
      const revisions = await port.revisionsInCommit(userId, commitId);
      const changes = [];
      for (const revision of revisions) {
        const before = commit.parentId ? await port.fileAsOf(userId, commit.parentId, revision.fileId) : null;
        changes.push({
          fileId: revision.fileId,
          before: before && !before.removed ? view(before) : null,
          after: revision.removed ? null : view(revision),
        });
      }
      return { commit, changes };
    },
  };
}
