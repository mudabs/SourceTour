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
import type { DiagramStory } from "~/server/story/story";
import { buildSequence, traceFlowWithModel } from "./sequence";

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

const graph: DiagramGraph = {
  groups: [],
  nodes: [
    node("user", "Writer", null),
    node("form", "Post form", "components/post.tsx"),
    node("actions", "Server actions", "app/actions.ts"),
    node("db", "Postgres", "prisma/schema.prisma"),
    node("lib", "Utilities", "lib"),
  ],
  edges: [
    {
      from: "actions",
      to: "db",
      label: "saves post",
      description: null,
      style: null,
      evidencePath: "lib/prisma.ts",
    },
  ],
};

const step = (nodeIds: string[], paths: string[]) => ({
  title: "Publishing a post",
  text: "The form sends the post to a server action, which saves it.",
  nodeIds,
  evidence: paths.map((path) => ({ path, url: `https://github.com/${path}` })),
});
const story = {
  version: 1,
  repository: "acme/blog",
  diagramGeneratedAt: "2026-12-13T00:00:00.000Z",
  generatedAt: "2026-12-13T00:00:00.000Z",
  ref: "main",
  model: "story-model",
  summary: "A blog.",
  steps: [
    step(["user", "form"], ["components/post.tsx"]),
    step(["actions", "db"], ["app/actions.ts", "README.md"]),
  ],
  parts: {},
} satisfies DiagramStory;

const pathTypes = new Map(
  [
    "README.md",
    "components/post.tsx",
    "app/actions.ts",
    "lib/prisma.ts",
    "lib/utils.ts",
    "prisma/schema.prisma",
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

function build(
  traced: {
    flow: string;
    messages: { from: string; to: string; text: string; file: string }[];
  },
  overrides: Partial<Parameters<typeof buildSequence>[0]> = {},
) {
  mocks.generateStructuredOutput.mockResolvedValue({ output: traced });
  return buildSequence({
    graph,
    story,
    pathTypes,
    readme: "# Blog",
    readSource: reader(),
    traceFlow: traceFlowWithModel({ signal: new AbortController().signal }),
    ...overrides,
  });
}

async function ready(promise: ReturnType<typeof buildSequence>) {
  const result = await promise;
  if (!result.available) throw new Error(result.reason);
  return result;
}

beforeEach(() => mocks.generateStructuredOutput.mockReset());

describe("sequence diagram", () => {
  it("draws the traced flow between map parts, and marks messages source-cited only when they cite a shown file of their own parts", async () => {
    const result = await ready(
      build({
        flow: "Publishing a post",
        messages: [
          { from: "user", to: "form", text: "fills in the post", file: "" },
          // Within the form part's file.
          {
            from: "form",
            to: "actions",
            text: "submit post form",
            file: "components/post.tsx",
          },
          // The file the map's connection between them cites.
          {
            from: "actions",
            to: "db",
            text: "save post",
            file: "lib/prisma.ts",
          },
          // Shown, but belongs to neither end.
          {
            from: "actions",
            to: "actions",
            text: "check profanity",
            file: "components/post.tsx",
          },
          // Inside an end's folder, but never shown.
          {
            from: "actions",
            to: "lib",
            text: "check words",
            file: "lib/utils.ts",
          },
          // Not parts of the map.
          { from: "browser", to: "form", text: "renders", file: "" },
          {
            from: "actions",
            to: "cache",
            text: "revalidate",
            file: "app/actions.ts",
          },
        ],
      }),
    );

    expect(result.mermaid).toBe(
      [
        "sequenceDiagram",
        "  title Publishing a post",
        "  participant n_user as Writer",
        "  participant n_form as Post form",
        "  participant n_actions as Server actions",
        "  participant n_db as Postgres",
        "  participant n_lib as Utilities",
        "  n_user-->>n_form: fills in the post (not source-cited)",
        "  n_form->>n_actions: submit post form",
        "  n_actions->>n_db: save post",
        "  n_actions-->>n_actions: check profanity (not source-cited)",
        "  n_actions-->>n_lib: check words (not source-cited)",
      ].join("\n"),
    );
    // Dashed messages still link the file they cite; a message citing none links nothing.
    expect(result.evidence).toEqual({
      m2: ["components/post.tsx"],
      m3: ["lib/prisma.ts"],
      m4: ["components/post.tsx"],
      m5: ["lib/utils.ts"],
    });
    expect(result.parts?.m4).toEqual({
      title: "4. Server actions → Server actions: check profanity",
      lines: [
        "Not source-cited: it cites components/post.tsx, which belongs to neither part and is no connection's file between them.",
      ],
    });
    expect(result.parts?.m5?.lines).toEqual([
      "Not source-cited: it cites lib/utils.ts, which was not shown to the model.",
    ]);
    expect(result.summary).toBe(
      "Shows \"Publishing a post\", picked by the model from the story's guided tour: 5 messages between 5 parts of the map. 2 are source-cited, citing a file that was shown to the model and belongs to one of the two parts or to a connection between them; 3 are dashed and marked not source-cited. A citation does not show that a message happens or that the order is right, and the files' contents are not checked. 2 messages naming parts that are not in the map were left out. The messages are written by test-model.",
    );
    await expect(validateMermaidSyntax(result.mermaid)).resolves.toMatchObject({
      valid: true,
    });
  });

  it("shows the model the tour's files, then its connections' files, then its parts' own files", async () => {
    const readSource = reader();
    await ready(
      build(
        {
          flow: "x",
          messages: [{ from: "form", to: "actions", text: "submit", file: "" }],
        },
        { readSource },
      ),
    );
    // The README is shown apart, and the reader reads source files only.
    expect(readSource).toHaveBeenCalledWith([
      "components/post.tsx",
      "app/actions.ts",
      "lib/prisma.ts",
    ]);
    const prompt = mocks.generateStructuredOutput.mock.calls[0]![0]
      .userPrompt as string;
    expect(prompt).toContain(
      "2. Publishing a post: The form sends the post to a server action, which saves it. (parts: actions, db)",
    );
    expect(prompt).toContain('actions -> db: "saves post"; lib/prisma.ts');
    expect(prompt).toContain('FILE "README.md"\n# Blog');
  });

  it("does not count a message as source-cited when the length cap cut its file's excerpt off", async () => {
    const readSource = vi.fn(
      async (paths: string[]): Promise<SourceContext> => ({
        text: 'FILE "components/post.tsx"\nexport {}\nEND FILE\n\nFILE "app/actions.ts" (partial excerpt)\nexport {}\nEND FILE\nconst',
        paths,
        // The reader says the second block was cut, though its body has an END FILE line.
        completePaths: ["components/post.tsx"],
        unavailableCount: 0,
      }),
    );
    const result = await ready(
      build(
        {
          flow: "x",
          messages: [
            {
              from: "actions",
              to: "db",
              text: "save post",
              file: "app/actions.ts",
            },
          ],
        },
        { readSource },
      ),
    );
    expect(result.mermaid).toContain(
      "n_actions-->>n_db: save post (not source-cited)",
    );
  });

  it("keeps hostile text inside its label in the sequence grammar", async () => {
    const result = await ready(
      build(
        {
          flow: "x\nlink n_form: Evil @ javascript:alert(1)",
          messages: [
            {
              from: "form",
              to: "actions",
              text: 'go;\nclick n_form "javascript:alert(1)" #59; <b>end',
              file: "components/post.tsx",
            },
          ],
        },
        {
          graph: {
            ...graph,
            nodes: graph.nodes.map((n) =>
              n.id === "form" ? { ...n, label: "end\nlinks n_actions: {}" } : n,
            ),
          },
        },
      ),
    );
    const lines = result.mermaid.split("\n");
    expect(lines).toEqual([
      "sequenceDiagram",
      "  title x link n_form Evil javascript alert(1)",
      "  participant n_form as end links n_actions",
      "  participant n_actions as Server actions",
      "  n_form->>n_actions: go click n_form javascript alert(1) 59 b end",
    ]);
    expect(sanitizeMermaidSourceForRender(result.mermaid)).toBe(result.mermaid);
    await expect(validateMermaidSyntax(result.mermaid)).resolves.toMatchObject({
      valid: true,
    });
  });

  it("caps the messages and names the flow even when the model gives no name", async () => {
    const result = await ready(
      build({
        flow: "  ",
        messages: Array.from({ length: 20 }, (_, i) => ({
          from: "form",
          to: "actions",
          text: `call ${i}`,
          file: "",
        })),
      }),
    );
    expect(result.mermaid).toContain("  title Main flow");
    expect(
      result.mermaid.split("\n").filter((l) => l.includes("-->>")),
    ).toHaveLength(16);
  });

  it("is not available, without a model call or file read, without a story or a map", async () => {
    const readSource = reader();
    expect(
      await build({ flow: "", messages: [] }, { story: null, readSource }),
    ).toEqual({
      available: false,
      reason: "This diagram starts from the map's story, and there is none.",
    });
    expect(
      await build({ flow: "", messages: [] }, { graph: null, readSource }),
    ).toMatchObject({ available: false });
    expect(readSource).not.toHaveBeenCalled();
    expect(mocks.generateStructuredOutput).not.toHaveBeenCalled();
  });

  it("is not available when the model traces nothing between the map's parts", async () => {
    expect(
      await build({
        flow: "x",
        messages: [{ from: "browser", to: "server", text: "get", file: "" }],
      }),
    ).toEqual({
      available: false,
      reason:
        "The model traced no messages between the map's parts. Making it again may give one.",
    });
  });
});
