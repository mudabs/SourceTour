import "server-only";

import {
  MAX_REFERENCE_FILES,
  MAX_SOURCE_FILES,
  rankSourcePaths,
} from "~/server/generate/repository-context";
import type { DiagramKindBuild, DiagramKindDefinition } from "./kinds";

/** More arrows than this stop being readable; the diagram says when some were left out. */
export const MAX_IMPORT_EDGES = 30;

function directory(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash < 0 ? "" : path.slice(0, slash);
}

/**
 * Labels sit in double quotes, where brackets and parentheses are plain text. This app draws labels as SVG text,
 * which never decodes entity codes, so the characters that could end the quote or start an entity become "_".
 */
function label(text: string): string {
  return text.replace(/["`#;&<>\\]/g, "_");
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

/** The gist of the dependencies, from every import found (not only the arrows drawn). */
function summarize(edges: readonly [string, string][], read: number): string {
  const importedBy = new Map<string, number>();
  const imports = new Map<string, number>();
  for (const [from, to] of edges) {
    imports.set(from, (imports.get(from) ?? 0) + 1);
    importedBy.set(to, (importedBy.get(to) ?? 0) + 1);
  }
  const top = (counts: Map<string, number>, n: number) =>
    [...counts].sort(([a, x], [b, y]) => y - x || (a < b ? -1 : 1)).slice(0, n);
  const used = top(importedBy, 3)
    .map(([path, count], index) =>
      index === 0
        ? `${path} (by ${plural(count, "file")})`
        : `${path} (${count})`,
    )
    .join(", ");
  const [heaviest, heaviestCount] = top(imports, 1)[0]!;
  const connected = new Set(edges.flat()).size;
  return `${connected} of the ${plural(read, "file")} read import one another. Most imported: ${used}. Imports the most: ${heaviest} (${plural(heaviestCount, "file")}).`;
}

function blobUrl(repository: string, ref: string, path: string): string {
  const encode = (value: string) =>
    value.split("/").map(encodeURIComponent).join("/");
  return `https://github.com/${repository}/blob/${encode(ref)}/${encode(path)}`;
}

/**
 * Which of the files read import which, from the import lists worked out from their text
 * (`source-references.ts`). Only imports between files that were read are drawn.
 */
export function buildImportGraph(params: {
  /** owner/repo */
  repository: string;
  ref: string;
  readPaths: readonly string[];
  references: Readonly<Record<string, readonly string[]>>;
}): DiagramKindBuild {
  const read = new Set(params.readPaths);
  const edges: [string, string][] = [];
  for (const from of [...read].sort()) {
    for (const to of [...new Set(params.references[from] ?? [])].sort()) {
      if (to !== from && read.has(to)) edges.push([from, to]);
    }
  }
  if (edges.length === 0) {
    return {
      available: false,
      reason: `No imports were found between the ${read.size} files read.`,
    };
  }

  // Over the cap, keep the arrows between the most connected files.
  const degree = new Map<string, number>();
  for (const edge of edges)
    for (const path of edge) degree.set(path, (degree.get(path) ?? 0) + 1);
  const weight = ([from, to]: [string, string]) =>
    degree.get(from)! + degree.get(to)!;
  const shown =
    edges.length <= MAX_IMPORT_EDGES
      ? edges
      : edges
          .map((edge, order) => ({ edge, order }))
          .sort((a, b) => weight(b.edge) - weight(a.edge) || a.order - b.order)
          .slice(0, MAX_IMPORT_EDGES)
          .sort((a, b) => a.order - b.order)
          .map(({ edge }) => edge);
  const files = [...new Set(shown.flat())].sort();
  const ids = new Map(files.map((path, index) => [path, `n${index}`]));
  const groups = new Map<string, string[]>();
  for (const path of files) {
    const folder = directory(path);
    groups.set(folder, [...(groups.get(folder) ?? []), path]);
  }

  const note = [
    `${read.size} files read. Files that were not read are not shown.`,
    shown.length < edges.length
      ? `Showing ${shown.length} of ${edges.length} imports, between the most connected files.`
      : "",
  ]
    .filter(Boolean)
    .join(" ");
  const lines = ["flowchart TB", `  note["${label(note)}"]`];
  [...groups].forEach(([folder, paths], index) => {
    lines.push(`  subgraph g${index}["${label(folder || "(top level)")}"]`);
    for (const path of paths) {
      // The folder box names the folder, so a file shows only its name.
      lines.push(
        `    ${ids.get(path)}["${label(path.slice(folder ? folder.length + 1 : 0))}"]`,
      );
    }
    lines.push("  end");
  });
  for (const [from, to] of shown) {
    lines.push(`  ${ids.get(from)} --> ${ids.get(to)}`);
  }
  for (const path of files) {
    lines.push(
      `  click ${ids.get(path)} "${blobUrl(params.repository, params.ref, path)}"`,
    );
  }

  const evidence: Record<string, string[]> = {};
  for (const path of files) evidence[ids.get(path)!] = [path];
  // An arrow's evidence is the file whose text holds the import.
  shown.forEach(([from], index) => {
    evidence[`e${index}`] = [from];
  });
  return {
    available: true,
    model: null,
    mermaid: lines.join("\n"),
    summary: summarize(edges, read.size),
    evidence,
  };
}

export const importGraph: DiagramKindDefinition = {
  id: "imports",
  // 1 to 3 were made only during development (entity-coded labels, full paths and 60 arrows, no summary).
  version: 4,
  usesModel: false,
  build: async ({ repository, github, readSource }) => {
    // The same files, ranked the same way, as the architecture generator reads.
    const ranked = rankSourcePaths(
      github,
      MAX_SOURCE_FILES + MAX_REFERENCE_FILES,
    );
    const source = await readSource(
      ranked.slice(0, MAX_SOURCE_FILES),
      ranked.slice(MAX_SOURCE_FILES),
    );
    return buildImportGraph({
      repository,
      ref: github.ref,
      readPaths: source.readPaths ?? source.paths,
      references: source.references ?? {},
    });
  },
};
