import "server-only";

import {
  MAX_REFERENCE_FILES,
  MAX_SOURCE_FILES,
  rankSourcePaths,
} from "~/server/generate/repository-context";
import type { DiagramKindBuild, DiagramKindDefinition } from "./kinds";

/** More arrows than this stop being readable; the diagram says when some were left out. */
export const MAX_IMPORT_EDGES = 60;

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

  const shown = edges.slice(0, MAX_IMPORT_EDGES);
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
      ? `Showing ${shown.length} of ${edges.length} imports.`
      : "",
  ]
    .filter(Boolean)
    .join(" ");
  const lines = ["flowchart LR", `  note["${label(note)}"]`];
  [...groups].forEach(([folder, paths], index) => {
    lines.push(`  subgraph g${index}["${label(folder || "(top level)")}"]`);
    for (const path of paths) {
      lines.push(`    ${ids.get(path)}["${label(path)}"]`);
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
    evidence,
  };
}

export const importGraph: DiagramKindDefinition = {
  id: "imports",
  // 1 was made only during development, with entity-coded labels.
  version: 2,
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
