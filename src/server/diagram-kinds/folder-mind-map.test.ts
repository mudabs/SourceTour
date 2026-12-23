import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { sanitizeMermaidSourceForRender } from "~/features/diagram/mermaid-security";
import type { RepositoryPathType } from "~/server/generate/github";
import { validateMermaidSyntax } from "~/server/generate/mermaid";
import { buildFolderMindMap, MAX_FOLDERS } from "./folder-mind-map";

function tree(
  files: string[],
  folders: string[] = [],
): Map<string, RepositoryPathType> {
  return new Map<string, RepositoryPathType>([
    ...folders.map((path) => [path, "tree"] as const),
    ...files.map((path) => [path, "blob"] as const),
  ]);
}

function mermaidOf(result: ReturnType<typeof buildFolderMindMap>): string {
  if (!result.available) throw new Error(result.reason);
  return result.mermaid;
}

/** Every file count in the drawing: per folder, at the root, and folded. */
function countedFiles(mermaid: string): number {
  return [
    ...mermaid.matchAll(/(\d+) files?(?: folded)?(?:\]|\)\)| - partial)/g),
  ].reduce((sum, match) => sum + Number(match[1]), 0);
}

describe("folder mind map", () => {
  it("draws the folder tree with each folder's own files", () => {
    const result = buildFolderMindMap({
      repository: "acme/demo",
      pathTypes: tree(
        [
          "README.md",
          "src/index.ts",
          "src/server/api.ts",
          "src/server/db.ts",
          "docs/guide.md",
        ],
        ["src", "src/server", "docs", "empty"],
      ),
    });

    expect(result).toEqual({
      available: true,
      model: null,
      mermaid: [
        "mindmap",
        "  root((acme/demo - 1 file))",
        "    f0[docs - 1 file]",
        "    f1[empty - 0 files]",
        "    f2[src - 1 file]",
        "      f3[server - 2 files]",
      ].join("\n"),
      evidence: {
        f0: ["docs"],
        f1: ["empty"],
        f2: ["src"],
        f3: ["src/server"],
      },
    });
  });

  it("keeps underscores that Mermaid would read as italics or bold", async () => {
    const mermaid = mermaidOf(
      buildFolderMindMap({
        repository: "acme/_demo_",
        pathTypes: tree(["__tests__/a.ts", "_app_/b.ts", "my_lib/c.ts"]),
      }),
    );
    expect(mermaid).toBe(
      [
        "mindmap",
        "  root((acme/\u2060_demo_\u2060 - 0 files))",
        "    f0[\u2060__tests__\u2060 - 1 file]",
        "    f1[\u2060_app_\u2060 - 1 file]",
        "    f2[my_lib - 1 file]",
      ].join("\n"),
    );
    expect(await validateMermaidSyntax(mermaid)).toEqual({ valid: true });
    expect(sanitizeMermaidSourceForRender(mermaid)).toBe(mermaid);
  });

  it("skips build output and finds folders the tree only implies", () => {
    const mermaid = mermaidOf(
      buildFolderMindMap({
        repository: "acme/demo",
        pathTypes: tree([
          "dist/app.js",
          "packages/web/build/out.js",
          "packages/web/src/app.ts",
          "packages/web/src/build",
        ]),
      }),
    );
    expect(mermaid).not.toMatch(/dist|build/);
    expect(mermaid).toContain("f0[packages - 0 files]");
    // A file named "build" still counts; only folders by that name are skipped.
    expect(mermaid).toContain("f2[src - 2 files]");
  });

  it("keeps large trees within the folder limit and says what was folded", () => {
    const files: string[] = [];
    for (let a = 0; a < 6; a += 1)
      for (let b = 0; b < 6; b += 1) {
        files.push(`m${a}/p${b}/y.ts`);
        for (let c = 0; c < 3; c += 1)
          files.push(`m${a}/p${b}/q${c}/deep/x.ts`);
      }
    const mermaid = mermaidOf(
      buildFolderMindMap({ repository: "acme/big", pathTypes: tree(files) }),
    );

    const folders = mermaid.match(/^\s+f\d+\[/gm) ?? [];
    expect(folders.length).toBe(MAX_FOLDERS);
    expect(mermaid).toMatch(/folded\d+\[\+\d+ folders, \d+ files folded\]/);
    // Nothing is lost: every file is counted once, drawn or folded.
    expect(countedFiles(mermaid)).toBe(files.length);
  });

  it("folds folders below the depth limit", () => {
    const mermaid = mermaidOf(
      buildFolderMindMap({
        repository: "acme/deep",
        pathTypes: tree(["a/b/c/d/e/f.ts", "a/b/c/g.ts"]),
      }),
    );
    expect(mermaid).toContain("f2[c - 1 file]");
    expect(mermaid).toContain("[+2 folders, 1 file folded]");
    expect(countedFiles(mermaid)).toBe(2);
  });

  it("says when GitHub listed only part of the tree", () => {
    expect(
      mermaidOf(
        buildFolderMindMap({
          repository: "acme/huge",
          pathTypes: tree(["src/a.ts"]),
          treeTruncated: true,
        }),
      ),
    ).toContain("root((acme/huge - 0 files - partial tree))");
  });

  it("is not available for a repository with no folders", () => {
    expect(
      buildFolderMindMap({
        repository: "acme/flat",
        pathTypes: tree(["README.md", "main.py", "dist/out.js"]),
      }),
    ).toEqual({
      available: false,
      reason: "Every file is at the top level, so there are no folders to map.",
    });
  });

  it("turns hostile folder names into plain, valid labels", async () => {
    const names = [
      "a]b",
      'q"uote',
      "back`tick",
      "x::icon(fa fa-book)",
      "%%{init: {}}%%",
      "click",
      "((round))",
      "{curly}",
      "naïve",
    ];
    const mermaid = mermaidOf(
      buildFolderMindMap({
        repository: "acme/odd",
        pathTypes: tree(names.map((name) => `${name}/file.ts`)),
      }),
    );

    expect(sanitizeMermaidSourceForRender(mermaid)).toBe(mermaid);
    expect(mermaid).not.toMatch(/::icon|%%|`|"/);
    expect(mermaid).toContain("[naïve - 1 file]");
    expect(await validateMermaidSyntax(mermaid)).toMatchObject({ valid: true });
  });
});
