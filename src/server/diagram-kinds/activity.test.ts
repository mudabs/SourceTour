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

import type { DiagramGraph } from "~/features/diagram/graph";
import { sanitizeMermaidSourceForRender } from "~/features/diagram/mermaid-security";
import { validateMermaidSyntax } from "~/server/generate/mermaid";
import type { SourceContext } from "~/server/generate/source-context";
import { buildActivity, traceProcessWithModel } from "./activity";

type Node = DiagramGraph["nodes"][number];
const node = (id: string, label: string, path: string | null) =>
  ({
    id,
    label,
    type: "component",
    description: null,
    groupId: null,
    path,
    shape: "box",
  }) satisfies Node;
const edge = (from: string, to: string, evidencePath: string | null) => ({
  from,
  to,
  label: "calls",
  description: null,
  style: null,
  evidencePath,
});

const graph: DiagramGraph = {
  groups: [],
  nodes: [
    node("form", "Post form", "components/post.tsx"),
    node("actions", "Server actions", "app/actions.ts"),
    node("lib", "Utilities", "lib"),
    node("db", "Postgres", null),
  ],
  edges: [
    edge("form", "actions", "components/post.tsx"),
    edge("actions", "db", "lib/prisma.ts"),
    edge("actions", "lib", "app/actions.ts"),
  ],
};

const pathTypes = new Map(
  [
    "components/post.tsx",
    "app/actions.ts",
    "lib/prisma.ts",
    "lib/utils.ts",
  ].map((path) => [path, "blob" as const]),
);

function reader() {
  return vi.fn(async (paths: string[]): Promise<SourceContext> => ({
    text: paths
      .map((path) => `FILE "${path}"\nexport {}\nEND FILE`)
      .join("\n\n"),
    paths,
    completePaths: paths,
    unavailableCount: 0,
  }));
}

type Step = {
  id: string;
  part: string;
  kind: "action" | "decision" | "parallel" | "end";
  text: string;
  file: string;
};
function build(
  traced: {
    process: string;
    steps: Step[];
    links: { from: string; to: string; label: string }[];
  },
  overrides: Partial<Parameters<typeof buildActivity>[0]> = {},
) {
  mocks.generateStructuredOutput.mockResolvedValue({ output: traced });
  return buildActivity({
    graph,
    pathTypes,
    readme: "",
    readSource: reader(),
    traceProcess: traceProcessWithModel({
      signal: new AbortController().signal,
    }),
    ...overrides,
  });
}

async function ready(promise: ReturnType<typeof buildActivity>) {
  const result = await promise;
  if (!result.available) throw new Error(result.reason);
  return result;
}

beforeEach(() => mocks.generateStructuredOutput.mockReset());

describe("activity diagram", () => {
  it("draws the traced process in lanes of map parts, and marks steps source-cited only when their own part's shown file backs them", async () => {
    const result = await ready(
      build({
        process: "Publishing a post",
        steps: [
          {
            id: "submit",
            part: "form",
            kind: "action",
            text: "submit the post",
            file: "components/post.tsx",
          },
          {
            id: "check",
            part: "actions",
            kind: "decision",
            text: "signed in?",
            file: "app/actions.ts",
          },
          // Shown, but the form's file, not this part's.
          {
            id: "split",
            part: "actions",
            kind: "parallel",
            text: "save and refresh",
            file: "components/post.tsx",
          },
          // In the part's folder, but never shown.
          {
            id: "clean",
            part: "lib",
            kind: "action",
            text: "check words",
            file: "lib/utils.ts",
          },
          // No file at all.
          {
            id: "save",
            part: "db",
            kind: "action",
            text: "store the post",
            file: "",
          },
          {
            id: "done",
            part: "actions",
            kind: "end",
            text: "show the post",
            file: "app/actions.ts",
          },
          // Not a part of the map, and a repeated id.
          { id: "cache", part: "cdn", kind: "action", text: "purge", file: "" },
          {
            id: "check",
            part: "actions",
            kind: "action",
            text: "again",
            file: "",
          },
        ],
        links: [
          { from: "submit", to: "check", label: "" },
          { from: "check", to: "split", label: "yes" },
          { from: "check", to: "submit", label: "no" },
          { from: "split", to: "clean", label: "" },
          { from: "split", to: "save", label: "" },
          { from: "save", to: "done", label: "" },
          // Ends that were dropped, and a repeat.
          { from: "split", to: "cache", label: "" },
          { from: "check", to: "split", label: "yes" },
        ],
      }),
    );

    expect(result.mermaid).toBe(
      [
        "flowchart TD",
        '  p0(["Process: Publishing a post"])',
        '  subgraph lane_form["Post form"]',
        "    direction TB",
        '    s1["submit the post"]',
        "  end",
        '  subgraph lane_actions["Server actions"]',
        "    direction TB",
        '    s2{"signed in?"}',
        '    s3{{"save and refresh (not source-cited)"}}',
        '    s6(["show the post"])',
        "  end",
        '  subgraph lane_lib["Utilities"]',
        "    direction TB",
        '    s4["check words (not source-cited)"]',
        "  end",
        '  subgraph lane_db["Postgres"]',
        "    direction TB",
        '    s5["store the post (not source-cited)"]',
        "  end",
        "  p0 --> s1",
        "  s1 --> s2",
        '  s2 -->|"yes"| s3',
        '  s2 -->|"no"| s1',
        "  s3 --> s4",
        "  s3 --> s5",
        "  s5 --> s6",
        "  classDef uncited stroke-dasharray: 5 5",
        "  class s3,s4,s5 uncited",
      ].join("\n"),
    );
    // Dashed steps still link the file they cite; a step citing none links nothing.
    expect(result.evidence).toEqual({
      s1: ["components/post.tsx"],
      s2: ["app/actions.ts"],
      s3: ["components/post.tsx"],
      s4: ["lib/utils.ts"],
      s6: ["app/actions.ts"],
    });
    expect(result.parts?.s3).toEqual({
      title: "3. Server actions: save and refresh",
      lines: [
        "Parallel.",
        "Not source-cited: it cites components/post.tsx, which does not belong to Server actions.",
      ],
    });
    expect(result.parts?.s4?.lines[1]).toBe(
      "Not source-cited: it cites lib/utils.ts, which was not shown to the model.",
    );
    expect(result.summary).toBe(
      "Shows \"Publishing a post\", picked by the model from the map and the files it cites: 6 steps in 4 parts of the map, with 1 decision and 1 parallel step. 3 are source-cited, citing a file that was shown to the model and belongs to the step's part; 3 are dashed and marked not source-cited. A citation does not show that a step happens or that the order is right, and the files' contents are not checked. 1 step in parts that are not in the map was left out. The steps are written by test-model.",
    );
    await expect(validateMermaidSyntax(result.mermaid)).resolves.toMatchObject({
      valid: true,
    });
  });

  it("shows the model the files the map's connections cite, most cited first, then its parts' files", async () => {
    const readSource = reader();
    const doubled = {
      ...graph,
      edges: [...graph.edges, edge("form", "db", "lib/prisma.ts")],
    };
    await ready(
      build(
        {
          process: "x",
          steps: [
            { id: "a", part: "form", kind: "action", text: "go", file: "" },
          ],
          links: [],
        },
        { graph: doubled, readSource },
      ),
    );
    expect(readSource).toHaveBeenCalledWith([
      "lib/prisma.ts",
      "components/post.tsx",
      "app/actions.ts",
    ]);
    const prompt = mocks.generateStructuredOutput.mock.calls[0]![0]
      .userPrompt as string;
    expect(prompt).toContain("lib: Utilities, component, lib");
    expect(prompt).toContain('actions -> db: "calls"; lib/prisma.ts');
  });

  it("does not count a step as source-cited when the length cap cut its file's excerpt off", async () => {
    const readSource = vi.fn(
      async (paths: string[]): Promise<SourceContext> => ({
        text: 'FILE "components/post.tsx"\nexport {}\nEND FILE\n\nFILE "app/actions.ts" (partial excerpt)\nexport {}\nEND FILE\nconst',
        paths,
        completePaths: ["components/post.tsx"],
        unavailableCount: 0,
      }),
    );
    const result = await ready(
      build(
        {
          process: "x",
          steps: [
            {
              id: "a",
              part: "actions",
              kind: "action",
              text: "save",
              file: "app/actions.ts",
            },
          ],
          links: [],
        },
        { readSource },
      ),
    );
    expect(result.mermaid).toContain('s1["save (not source-cited)"]');
  });

  it("keeps hostile text inside its labels", async () => {
    const result = await ready(
      build(
        {
          process: 'x"]\nclick p0 "javascript:alert(1)"',
          steps: [
            {
              id: "a",
              part: "form",
              kind: "decision",
              text: 'ok?"}\nclick s1 "javascript:alert(1)" #59; <b>',
              file: "components/post.tsx",
            },
            { id: "b", part: "actions", kind: "end", text: "end", file: "" },
          ],
          links: [{ from: "a", to: "b", label: 'yes"| s1 --> p0 %%{init' }],
        },
        {
          graph: {
            ...graph,
            nodes: graph.nodes.map((n) =>
              n.id === "form" ? { ...n, label: 'Form"]\nend\nsubgraph x' } : n,
            ),
          },
        },
      ),
    );
    expect(
      result.mermaid.split("\n").filter((line) => /^\s*click\b/.test(line)),
    ).toEqual([]);
    expect(result.mermaid).toContain(
      'subgraph lane_form["Form_] end subgraph x"]',
    );
    expect(result.mermaid).toContain(
      's1{"ok?_} click s1 _javascript:alert(1)_ _59_ _b_"}',
    );
    expect(result.mermaid).toContain('s1 -->|"yes__ s1 --_ p0 %{init"| s2');
    expect(sanitizeMermaidSourceForRender(result.mermaid)).toBe(result.mermaid);
    await expect(validateMermaidSyntax(result.mermaid)).resolves.toMatchObject({
      valid: true,
    });
  });

  it("caps the steps and names the process even when the model gives no name", async () => {
    const result = await ready(
      build({
        process: " ",
        steps: Array.from({ length: 30 }, (_, i) => ({
          id: `s${i}`,
          part: "form",
          kind: "action" as const,
          text: `step ${i}`,
          file: "",
        })),
        links: [],
      }),
    );
    expect(result.mermaid).toContain('p0(["Process: Main process"])');
    expect(Object.keys(result.parts ?? {})).toHaveLength(24);
  });

  it("is not available without map parts, readable files or traced steps", async () => {
    const readSource = reader();
    expect(
      await build(
        { process: "", steps: [], links: [] },
        { graph: null, readSource },
      ),
    ).toMatchObject({ available: false });
    expect(readSource).not.toHaveBeenCalled();
    expect(
      await build(
        { process: "", steps: [], links: [] },
        { pathTypes: new Map() },
      ),
    ).toEqual({
      available: false,
      reason:
        "None of the files the map's parts and connections cite could be read, so there is nothing to trace a process through.",
    });
    expect(mocks.generateStructuredOutput).not.toHaveBeenCalled();
    expect(
      await build({
        process: "x",
        steps: [{ id: "a", part: "cdn", kind: "action", text: "go", file: "" }],
        links: [],
      }),
    ).toEqual({
      available: false,
      reason:
        "The model traced no steps in the map's parts. Making it again may give one.",
    });
  });
});
