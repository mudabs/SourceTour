import "server-only";

import type { RepositoryPathType } from "~/server/generate/github";
import { isArchitectureSource } from "~/server/generate/repository-context";
import type { SourceContext } from "~/server/generate/source-context";

/** Characters of the README shown when it is asked for. */
const MAX_README_CHARS = 8_000;
const README = /^readme(?:\.[\w-]+)?$/i;
/** Every place GitHub looks for the README it returns: `.github/`, the root and `docs/`. */
const ANY_README = /^(?:\.github\/|docs\/)?readme(?:\.[\w-]+)?$/i;

/**
 * Shows a model the given files, most important first: source files through the reader, within its budget, and the
 * root README when it is asked for. `shown` holds only the files whose whole excerpt is in `text`, so a model's
 * citation can be checked against what it was really given.
 */
export async function showFiles(params: {
  paths: readonly string[];
  pathTypes: ReadonlyMap<string, RepositoryPathType>;
  readme: string;
  readSource: (paths: string[]) => Promise<SourceContext>;
}): Promise<{ shown: Set<string>; text: string }> {
  const sources = params.paths.filter(isArchitectureSource);
  const source = sources.length ? await params.readSource(sources) : null;
  // The reader's final length cap can cut a listed file's excerpt off, so a
  // file counts as shown only when the reader says its whole block is there.
  const shown = new Set(source?.completePaths ?? []);
  const files = shown.size ? [source!.text] : [];
  // GitHub gives the README's text but not its path, and may take it from
  // `.github/` or `docs/`, so it is shown only when the root README is the
  // only one in those places.
  const readmes = [...params.pathTypes.keys()].filter((path) =>
    ANY_README.test(path),
  );
  const readme =
    readmes.length === 1 &&
    README.test(readmes[0]!) &&
    params.paths.includes(readmes[0]!)
      ? readmes[0]
      : null;
  if (readme && params.readme.trim()) {
    shown.add(readme);
    files.push(
      `FILE ${JSON.stringify(readme)}\n${params.readme.slice(0, MAX_README_CHARS)}\nEND FILE`,
    );
  }
  return { shown, text: files.join("\n\n") };
}

/** Whether a file is a map part's own file or lies in its folder. */
export function within(path: string, partPath: string | null): boolean {
  if (!partPath) return false;
  const base = partPath.replace(/\/+$/, "");
  return path === base || path.startsWith(`${base}/`);
}
