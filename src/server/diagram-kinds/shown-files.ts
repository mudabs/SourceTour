import "server-only";

import type { RepositoryPathType } from "~/server/generate/github";
import { isArchitectureSource } from "~/server/generate/repository-context";
import type { SourceContext } from "~/server/generate/source-context";

/** Characters of the README shown when it is asked for. */
const MAX_README_CHARS = 8_000;
const README = /^readme(?:\.[\w-]+)?$/i;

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
  // file counts as shown only when its whole block reached the model.
  const shown = new Set(
    (source?.paths ?? []).filter((path) => wholeExcerpt(source!.text, path)),
  );
  const files = shown.size ? [source!.text] : [];
  // GitHub gives the README's text but not its path, so it is shown only when
  // the repository has one README at its root.
  const readmes = [...params.pathTypes.keys()].filter((path) =>
    README.test(path),
  );
  const readme =
    readmes.length === 1 && params.paths.includes(readmes[0]!)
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

function wholeExcerpt(text: string, path: string) {
  const header = `FILE ${JSON.stringify(path)}`;
  for (const suffix of ["\n", " (partial excerpt)\n"]) {
    const start = text.indexOf(`${header}${suffix}`);
    if (start === 0 || (start > 0 && text[start - 1] === "\n"))
      return text.indexOf("\nEND FILE", start) !== -1;
  }
  return false;
}
