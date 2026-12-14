import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { sanitizeMermaidSourceForRender } from "~/features/diagram/mermaid-security";
import type { GithubData, RepositoryPathType } from "~/server/generate/github";
import { validateMermaidSyntax } from "~/server/generate/mermaid";
import { createReferenceResolver } from "~/server/generate/source-references";
import {
  buildImportGraph,
  importGraph,
  MAX_IMPORT_EDGES,
} from "./import-graph";

const SHA = "b".repeat(40);

/** Import lists for fixture files, worked out by the same resolver the generator uses. */
function referencesOf(files: Record<string, string>) {
  const pathTypes = new Map<string, RepositoryPathType>(
    Object.keys(files).map((path) => [path, "blob"]),
  );
  const resolve = createReferenceResolver(pathTypes);
  return Object.fromEntries(
    Object.entries(files).map(([path, text]) => [path, resolve(path, text)]),
  );
}

function mermaidOf(result: ReturnType<typeof buildImportGraph>): string {
  if (!result.available) throw new Error(result.reason);
  return result.mermaid;
}

describe("import graph", () => {
  it("draws only imports found in the text of files that were read", () => {
    const files = {
      "src/index.ts":
        'import { api } from "./server/api";\nimport pg from "pg";',
      "src/server/api.ts":
        'import { query } from "./db";\nimport { log } from "../lib/log";',
      "src/server/db.ts": "export const query = () => 1;",
      // Imported by api.ts but not read, so not drawn.
      "src/lib/log.ts": "export const log = () => {};",
    };
    const result = buildImportGraph({
      repository: "acme/demo",
      ref: SHA,
      readPaths: ["src/index.ts", "src/server/api.ts", "src/server/db.ts"],
      references: referencesOf(files),
    });

    expect(result).toEqual({
      available: true,
      model: null,
      mermaid: [
        "flowchart TB",
        '  note["3 files read. Files that were not read are not shown."]',
        '  subgraph g0["src"]',
        '    n0["index.ts"]',
        "  end",
        '  subgraph g1["src/server"]',
        '    n1["api.ts"]',
        '    n2["db.ts"]',
        "  end",
        "  n0 --> n1",
        "  n1 --> n2",
        `  click n0 "https://github.com/acme/demo/blob/${SHA}/src/index.ts"`,
        `  click n1 "https://github.com/acme/demo/blob/${SHA}/src/server/api.ts"`,
        `  click n2 "https://github.com/acme/demo/blob/${SHA}/src/server/db.ts"`,
      ].join("\n"),
      summary:
        "3 of the 3 files read import one another. Most imported: src/server/api.ts (by 1 file), src/server/db.ts (1). Imports the most: src/index.ts (1 file).",
      evidence: {
        n0: ["src/index.ts"],
        n1: ["src/server/api.ts"],
        n2: ["src/server/db.ts"],
        e0: ["src/index.ts"],
        e1: ["src/server/api.ts"],
      },
    });
  });

  it("keeps the arrows between the most connected files and says how many were left out", () => {
    const files: Record<string, string> = {
      "hub.ts": "export const hub = 1;",
      // A pair that imports nothing else is the least connected.
      "a/x.ts": 'import { y } from "./y";',
      "a/y.ts": "export const y = 1;",
    };
    for (let i = 0; i < 40; i += 1) {
      files[`f${i}.ts`] = 'import { hub } from "./hub";';
    }
    const result = buildImportGraph({
      repository: "acme/big",
      ref: SHA,
      readPaths: Object.keys(files),
      references: referencesOf(files),
    });
    const mermaid = mermaidOf(result);
    expect(mermaid.match(/ --> /g)).toHaveLength(MAX_IMPORT_EDGES);
    // The summary counts every import found, including those past the cap.
    expect(result).toMatchObject({
      summary:
        "43 of the 43 files read import one another. Most imported: hub.ts (by 40 files), a/y.ts (1). Imports the most: a/x.ts (1 file).",
    });
    expect(mermaid).toContain(
      `Showing ${MAX_IMPORT_EDGES} of 41 imports, between the most connected files.`,
    );
    expect(mermaid).toContain('["hub.ts"]');
    expect(mermaid).not.toContain('["x.ts"]');
  });

  it("is not available when the files read import none of each other", () => {
    const files = {
      "a.ts": 'import x from "react";',
      "b.py": "import os",
    };
    expect(
      buildImportGraph({
        repository: "acme/flat",
        ref: SHA,
        readPaths: Object.keys(files),
        references: referencesOf(files),
      }),
    ).toEqual({
      available: false,
      reason: "No imports were found between the 2 files read.",
    });
  });

  it("escapes paths so they stay labels and links stay on GitHub", async () => {
    const odd = 'src/we"ird] (x)/a`b{c}#1.ts';
    const mermaid = mermaidOf(
      buildImportGraph({
        repository: "acme/odd",
        ref: SHA,
        readPaths: ["src/main.ts", odd],
        references: { "src/main.ts": [odd] },
      }),
    );
    expect(sanitizeMermaidSourceForRender(mermaid)).toBe(mermaid);
    // Brackets stay readable; the quote, backtick and entity starters do not survive.
    expect(mermaid).toContain('subgraph g1["src/we_ird] (x)"]');
    expect(mermaid).toContain('n1["a_b{c}_1.ts"]');
    expect(mermaid).toContain(
      `click n1 "https://github.com/acme/odd/blob/${SHA}/src/we%22ird%5D%20(x)/a%60b%7Bc%7D%231.ts"`,
    );
    expect(await validateMermaidSyntax(mermaid)).toMatchObject({ valid: true });
  });

  it("reads the same files the architecture generator reads", async () => {
    const paths = ["src/app.ts", "src/db.ts", "README.md"];
    const github = {
      ref: SHA,
      fileTree: paths.join("\n"),
      pathTypes: new Map<string, RepositoryPathType>([
        ["src", "tree"],
        ...paths.map((path) => [path, "blob"] as const),
      ]),
      sourceBlobs: new Map(
        paths.map((path) => [path, { sha: SHA, size: 100 }]),
      ),
    } as unknown as GithubData;
    const readSource = vi.fn(async () => ({
      text: "",
      paths: ["src/app.ts"],
      readPaths: ["src/app.ts", "src/db.ts"],
      references: { "src/app.ts": ["src/db.ts"] },
      unavailableCount: 0,
    }));

    const result = await importGraph.build({
      repository: "acme/demo",
      map: {} as never,
      github,
      readSource,
      readTargeted: vi.fn(),
      readStory: vi.fn(),
      signal: new AbortController().signal,
    });

    expect(readSource).toHaveBeenCalledTimes(1);
    const [selected, referenced] = readSource.mock.calls[0] as unknown as [
      string[],
      string[],
    ];
    expect([...selected, ...referenced]).toEqual(
      expect.arrayContaining(["src/app.ts", "src/db.ts"]),
    );
    expect(result).toMatchObject({ available: true });
  });
});
