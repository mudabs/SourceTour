import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const mocks = vi.hoisted(() => ({ generateStructuredOutput: vi.fn() }));
vi.mock("~/server/generate/openai", () => ({
  generateStructuredOutput: mocks.generateStructuredOutput,
}));
vi.mock("~/server/generate/model-config", () => ({
  getGenerationProvider: () => "openai",
  getModel: () => "test-model",
}));

import { DIAGRAM_KIND_OPTIONS } from "~/features/diagram/kinds";
import { sanitizeMermaidSourceForRender } from "~/features/diagram/mermaid-security";
import { validateMermaidSyntax } from "~/server/generate/mermaid";
import type { SourceContext } from "~/server/generate/source-context";
import { buildUseCase, listUseCasesWithModel } from "./use-case";

const tree = (...paths: string[]) =>
  new Map(paths.map((path) => [path, "blob" as const]));
const pathTypes = tree(
  "README.md",
  "app/posts/page.tsx",
  "bin/import.ts",
  "lib/format.ts",
  "package.json",
);

const reader = (complete?: string[]) =>
  vi.fn(async (paths: string[]): Promise<SourceContext> => ({
    text: paths
      .map((path) => `FILE "${path}"\nexport {}\nEND FILE`)
      .join("\n\n"),
    paths,
    completePaths: complete ?? paths,
    unavailableCount: 0,
  }));

const item = (goal: string, actors: string[], file: string) => ({
  goal,
  actors,
  file,
});

function build(
  useCases: ReturnType<typeof item>[],
  overrides: Partial<Parameters<typeof buildUseCase>[0]> = {},
) {
  mocks.generateStructuredOutput.mockResolvedValue({ output: { useCases } });
  return buildUseCase({
    repository: "acme/blog",
    github: { pathTypes, readme: "# Blog" },
    readSource: reader(),
    listUseCases: listUseCasesWithModel({
      signal: new AbortController().signal,
    }),
    ...overrides,
  });
}
async function ready(promise: ReturnType<typeof buildUseCase>) {
  const result = await promise;
  if (!result.available) throw new Error(result.reason);
  return result;
}
const prompt = () =>
  mocks.generateStructuredOutput.mock.calls[0]![0].userPrompt as string;

beforeEach(() => mocks.generateStructuredOutput.mockReset());

describe("use case diagram", () => {
  it("draws every use case as citing a shown file or as marked not source-cited", async () => {
    const result = await ready(
      build([
        item("Read posts", ["Visitor", "Writer"], "app/posts/page.tsx"),
        item("Publish a post", ["writer"], "README.md"),
        item("Export posts", ["Writer"], "app/export/page.tsx"),
        item("Comment on a post", ["Visitor"], ""),
      ]),
    );

    expect(result.mermaid).toBe(
      [
        "flowchart LR",
        '  a0["Visitor<br/>[Actor]"]',
        '  a1["Writer<br/>[Actor]"]',
        '  subgraph system["acme/blog<br/>[Software system]"]',
        '    u0(["Read posts"])',
        '    u1(["Publish a post"])',
        '    u2(["Export posts (not source-cited)"])',
        '    u3(["Comment on a post (not source-cited)"])',
        "  end",
        "  u0 --- a0",
        "  a1 --- u0",
        "  a1 --- u1",
        "  a1 --- u2",
        "  u3 --- a0",
        "  u0 ~~~ u3",
        "  classDef uncited stroke-dasharray: 5 5",
        "  class u2,u3 uncited",
      ].join("\n"),
    );
    expect(result.evidence).toEqual({
      a0: ["app/posts/page.tsx"],
      a1: ["app/posts/page.tsx", "README.md"],
      u0: ["app/posts/page.tsx"],
      u1: ["README.md"],
      u2: ["app/export/page.tsx"],
    });
    expect(result.parts?.u0).toEqual({
      title: "Read posts (use case)",
      lines: [
        "Done by Visitor, Writer.",
        "Source-cited: app/posts/page.tsx, which was shown to the model.",
      ],
    });
    expect(result.parts?.u2?.lines[1]).toBe(
      "Not source-cited: it cites app/export/page.tsx, which was not shown to the model.",
    );
    expect(result.parts?.u3?.lines[1]).toBe(
      "Not source-cited: it cites no file.",
    );
    await expect(validateMermaidSyntax(result.mermaid)).resolves.toMatchObject({
      valid: true,
    });
  });

  it("notes when the use cases come mostly from the README, and how many do otherwise", async () => {
    const summary = async (...files: string[]) =>
      (
        await ready(
          build(files.map((file, i) => item(`Goal ${i}`, ["Visitor"], file))),
        )
      ).summary;
    expect(await summary("README.md", "README.md", "bin/import.ts")).toBe(
      "3 use cases for 1 actor, named by test-model. 3 are source-cited, citing a file that was shown to the model; 0 are dashed and marked not source-cited. They come mostly from the README, which says what a project means to do, not what it does. Whether a cited file supports its use case is not checked.",
    );
    expect(await summary("README.md", "bin/import.ts")).toContain(
      "1 comes from the README",
    );
    expect(await summary("bin/import.ts")).not.toContain("README");
    expect(
      DIAGRAM_KIND_OPTIONS.find((kind) => kind.id === "use-case")?.description,
    ).toContain("mostly from the README");
  });

  it("shows routes and commands before other files, and lists the entry points that do not fit", async () => {
    const routes = Array.from({ length: 30 }, (_, i) => `api/r${i}/route.ts`);
    const readSource = reader();
    await ready(
      build([item("Read posts", ["Visitor"], "README.md")], {
        github: {
          pathTypes: tree("README.md", "lib/storage-client.ts", ...routes),
          readme: "# Blog",
        },
        readSource,
      }),
    );
    const asked = readSource.mock.calls[0]![0];
    expect(asked.slice(0, 9).every((path) => routes.includes(path))).toBe(true);
    expect(asked).toContain("lib/storage-client.ts");
    const [files, others] = prompt().split("Other entry points");
    expect(files).toContain('FILE "README.md"\n# Blog');
    const unshown = routes.filter((path) => !asked.includes(path));
    expect(unshown.length).toBeGreaterThan(0);
    for (const path of unshown) expect(others).toContain(`"${path}"`);
    expect(others).not.toContain("storage-client");
  });

  it("marks a use case whose file was cut off by the reader's length cap", async () => {
    const result = await ready(
      build([item("Read posts", ["Visitor"], "app/posts/page.tsx")], {
        readSource: reader(["package.json"]),
      }),
    );
    expect(result.mermaid).toContain("Read posts (not source-cited)");
  });

  it("joins a repeated use case's actors and drops one that has none", async () => {
    const result = await ready(
      build([
        item("Read posts", ["Visitor"], "README.md"),
        item("read posts.", ["Writer"], ""),
        item("Rebuild the cache", [" "], "README.md"),
      ]),
    );
    expect(result.mermaid.match(/\(\[/g)).toHaveLength(1);
    expect(result.mermaid).toContain("a0 --- u0\n  u0 --- a1");
  });

  it("caps the actors and use cases and says how many were left out", async () => {
    const result = await ready(
      build([
        ...Array.from({ length: 10 }, (_, i) =>
          item(`Goal ${i}`, [`Actor ${i}`], "README.md"),
        ),
        ...Array.from({ length: 15 }, (_, i) =>
          item(`Aim ${i}`, ["Actor 0"], "README.md"),
        ),
      ]),
    );
    expect(result.mermaid.match(/\[Actor\]/g)).toHaveLength(8);
    expect(result.mermaid.match(/\(\[/g)).toHaveLength(20);
    expect(result.summary).toContain(
      "5 more were left out to keep the diagram readable.",
    );
  });

  it("splits many use cases into two columns, even when one actor does them all", async () => {
    const goals = (count: number, actor: string) =>
      Array.from({ length: count }, (_, i) =>
        item(`${actor} goal ${i}`, [actor], "README.md"),
      );
    const alone = await ready(build(goals(20, "Owner")));
    expect(alone.mermaid.match(/ ~~~ /g)).toHaveLength(10);
    expect(alone.mermaid.match(/a0 --- u/g)).toHaveLength(10);
    expect(alone.mermaid.match(/u\d+ --- a0again/g)).toHaveLength(10);
    expect(alone.mermaid).toContain('a0again["Owner<br/>[Same actor]"]');
    expect(Object.keys(alone.parts!)).toHaveLength(21);
    expect(alone.mermaid.match(/^    u\d+/gm)).toEqual(
      Array.from({ length: 20 }, (_, i) => `    u${i}`),
    );

    const uneven = await ready(
      build([...goals(14, "Owner"), ...goals(4, "Guest")]),
    );
    expect(uneven.mermaid.match(/ ~~~ /g)).toHaveLength(9);
    expect(uneven.mermaid.match(/u\d+ --- a1/g)).toHaveLength(4);
    expect(uneven.mermaid.match(/u\d+ --- a0again/g)).toHaveLength(5);

    const few = await ready(build(goals(5, "Owner")));
    expect(few.mermaid).not.toMatch(/~~~|again/);
  });

  it("keeps hostile text inside its labels", async () => {
    const hostile = 'x"]\nclick u0 "javascript:alert(1)" %%{init <b>#59;|';
    const result = await ready(build([item(hostile, [hostile], hostile)]));
    expect(result.mermaid).not.toMatch(/^\s*click\b/m);
    expect(result.mermaid).not.toMatch(/%%|<b>|#|;/);
    expect(sanitizeMermaidSourceForRender(result.mermaid)).toBe(result.mermaid);
    await expect(validateMermaidSyntax(result.mermaid)).resolves.toMatchObject({
      valid: true,
    });
  });

  it("is not available when nothing can be read or no use case is named", async () => {
    expect(
      await build([], { github: { pathTypes: new Map(), readme: "" } }),
    ).toMatchObject({ available: false });
    expect(mocks.generateStructuredOutput).not.toHaveBeenCalled();
    expect(await build([])).toEqual({
      available: false,
      reason:
        "The model named no use cases with someone who does them. Making it again may give some.",
    });
  });
});
