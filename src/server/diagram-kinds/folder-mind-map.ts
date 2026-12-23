import "server-only";

import type { RepositoryPathType } from "~/server/generate/github";
import type { DiagramKindBuild, DiagramKindDefinition } from "./kinds";
import { keepUnderscores } from "./mermaid-text";

/** Folders deeper than this are folded into their parent. */
const MAX_DEPTH = 3;
/** At most this many folders are drawn; the deepest are folded first. */
export const MAX_FOLDERS = 40;
/**
 * Build output. The re-read tree already leaves out dependencies and vendored code (`node_modules`, `vendor`,
 * `venv`, …), images, fonts, lockfiles and minified files, so the counts below are of what remains.
 */
const SKIPPED = new Set(["dist", "build", "generated"]);

interface Folder {
  path: string;
  name: string;
  depth: number;
  /** Files directly in this folder. */
  files: number;
  children: Folder[];
}

/** Mind map labels keep letters, digits and a few separators; anything else could be Mermaid syntax. */
function label(text: string): string {
  return keepUnderscores(text.replace(/[^\p{L}\p{N} ._\-@+,/]/gu, "_"));
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

function totals(folder: Folder): { folders: number; files: number } {
  let folders = 1;
  let files = folder.files;
  for (const child of folder.children) {
    const inner = totals(child);
    folders += inner.folders;
    files += inner.files;
  }
  return { folders, files };
}

/** A direct rendering of the repository's folders, with every file counted in the folder that holds it. */
export function buildFolderMindMap(params: {
  repository: string;
  pathTypes: ReadonlyMap<string, RepositoryPathType>;
  treeTruncated?: boolean;
}): DiagramKindBuild {
  const root: Folder = { path: "", name: "", depth: 0, files: 0, children: [] };
  const folders = new Map<string, Folder>([["", root]]);
  const ensure = (path: string): Folder => {
    const known = folders.get(path);
    if (known) return known;
    const slash = path.lastIndexOf("/");
    const parent = ensure(slash < 0 ? "" : path.slice(0, slash));
    const folder: Folder = {
      path,
      name: path.slice(slash + 1),
      depth: parent.depth + 1,
      files: 0,
      children: [],
    };
    parent.children.push(folder);
    folders.set(path, folder);
    return folder;
  };

  for (const [path, type] of params.pathTypes) {
    const segments = path.split("/");
    // A file named "build" is kept; only folders by these names are skipped.
    const folders = type === "tree" ? segments : segments.slice(0, -1);
    if (folders.some((segment) => SKIPPED.has(segment.toLowerCase()))) {
      continue;
    }
    if (type === "tree") {
      ensure(path);
    } else {
      ensure(segments.slice(0, -1).join("/")).files += 1;
    }
  }
  if (root.children.length === 0) {
    return {
      available: false,
      reason: "Every file is at the top level, so there are no folders to map.",
    };
  }
  for (const folder of folders.values()) {
    folder.children.sort((a, b) => a.name.localeCompare(b.name));
  }

  // Breadth first, so the limit folds the deepest folders.
  const shown = new Set<Folder>();
  const queue = [...root.children];
  for (let folder = queue.shift(); folder; folder = queue.shift()) {
    if (folder.depth > MAX_DEPTH || shown.size >= MAX_FOLDERS) continue;
    shown.add(folder);
    queue.push(...folder.children);
  }

  const lines = [
    "mindmap",
    `  root((${label(params.repository)} - ${plural(root.files, "file")}${params.treeTruncated ? " - partial tree" : ""}))`,
  ];
  const evidence: Record<string, string[]> = {};
  const draw = (folder: Folder, indent: string) => {
    const hidden = { folders: 0, files: 0 };
    for (const child of folder.children) {
      if (shown.has(child)) {
        const id = `f${Object.keys(evidence).length}`;
        evidence[id] = [child.path];
        lines.push(
          `${indent}${id}[${label(child.name)} - ${plural(child.files, "file")}]`,
        );
        draw(child, `${indent}  `);
      } else {
        const inner = totals(child);
        hidden.folders += inner.folders;
        hidden.files += inner.files;
      }
    }
    if (hidden.folders > 0) {
      lines.push(
        `${indent}folded${lines.length}[+${plural(hidden.folders, "folder")}, ${plural(hidden.files, "file")} folded]`,
      );
    }
  };
  draw(root, "    ");

  return {
    available: true,
    model: null,
    mermaid: lines.join("\n"),
    evidence,
  };
}

export const folderMindMap: DiagramKindDefinition = {
  id: "folders",
  version: 2,
  usesModel: false,
  build: async ({ repository, github }) =>
    buildFolderMindMap({
      repository,
      pathTypes: github.pathTypes,
      treeTruncated: github.treeTruncated,
    }),
};
