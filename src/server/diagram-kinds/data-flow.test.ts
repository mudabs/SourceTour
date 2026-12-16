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
import { buildDataFlow, nameFlowsWithModel } from "./data-flow";

type Node = DiagramGraph["nodes"][number];
const node = (id: string, path: string | null, shape: Node["shape"] = "box") =>
  ({
    id,
    label: id[0]!.toUpperCase() + id.slice(1),
    type: "component",
    description: null,
    groupId: null,
    path,
    shape,
  }) satisfies Node;
const edge = (
  from: string,
  to: string,
  label: string,
  evidencePath: string | null,
) => ({ from, to, label, description: null, style: null, evidencePath });

const graph: DiagramGraph = {
  groups: [],
  nodes: [
    node("visitor", null, "circle"),
    node("web", "src/web.ts"),
    node("api", "src/api.ts"),
    node("db", "src/db.ts", "database"),
    node("stripe", null),
  ],
  edges: [
    edge("visitor", "web", "opens", "README.md"),
    edge("web", "api", "calls", "src/web.ts"),
    edge("api", "db", "stores", "src/api.ts"),
    edge("api", "stripe", "charges", "deploy/payments.yaml"),
    edge("api", "web", "replies", null),
  ],
};

const pathTypes = new Map([
  ["README.md", "blob" as const],
  ["src/web.ts", "blob" as const],
  ["src/api.ts", "blob" as const],
  ["src/db.ts", "blob" as const],
]);

/** Shows the first `limit` source files it is asked for, as the real reader does within its budget. */
function reader(limit = 12) {
  return vi.fn(async (paths: string[]): Promise<SourceContext> => ({
    text: paths
      .slice(0, limit)
      .map((path) => `FILE "${path}"\nexport {}\nEND FILE`)
      .join("\n\n"),
    paths: paths.slice(0, limit),
    completePaths: paths.slice(0, limit),
    unavailableCount: 0,
  }));
}

function build(
  flows: { connection: number; data: string; file: string }[],
  overrides: Partial<Parameters<typeof buildDataFlow>[0]> = {},
) {
  mocks.generateStructuredOutput.mockResolvedValue({ output: { flows } });
  return buildDataFlow({
    repository: "acme/shop",
    ref: "main",
    graph,
    pathTypes,
    readme: "# Shop\nVisitors open the web app.",
    readSource: reader(),
    nameFlows: nameFlowsWithModel({ signal: new AbortController().signal }),
    ...overrides,
  });
}

async function ready(promise: ReturnType<typeof buildDataFlow>) {
  const result = await promise;
  if (!result.available) throw new Error(result.reason);
  return result;
}

beforeEach(() => mocks.generateStructuredOutput.mockReset());

describe("data flow diagram", () => {
  it("draws the map's connections with the data the cited files back, and marks the rest unproven", async () => {
    const result = await ready(
      build([
        { connection: 0, data: "page request", file: "README.md" },
        { connection: 1, data: "generation request", file: "src/web.ts" },
        // Cites a file other than its connection's own.
        { connection: 2, data: "diagram record", file: "src/web.ts" },
        // Its file is not source code, so it was never shown.
        {
          connection: 3,
          data: "payment details",
          file: "deploy/payments.yaml",
        },
        // No connection 9, and a second name for connection 1.
        { connection: 9, data: "invented", file: "src/api.ts" },
        { connection: 1, data: "something else", file: "src/web.ts" },
      ]),
    );

    expect(result.mermaid).toBe(
      [
        "flowchart TD",
        '  n_visitor["Visitor"]',
        '  n_web(["Web"])',
        '  n_api(["Api"])',
        '  n_db[("Db")]',
        '  n_stripe["Stripe"]',
        '  n_visitor -->|"page request"| n_web',
        '  n_web -->|"generation request"| n_api',
        '  n_api -.->|"diagram record (unproven)"| n_db',
        '  n_api -.->|"payment details (unproven)"| n_stripe',
        "  n_api -.-> n_web",
        '  click n_web "https://github.com/acme/shop/blob/main/src/web.ts"',
        '  click n_api "https://github.com/acme/shop/blob/main/src/api.ts"',
        '  click n_db "https://github.com/acme/shop/blob/main/src/db.ts"',
      ].join("\n"),
    );
    expect(result.evidence).toEqual({
      e0: ["README.md"],
      e1: ["src/web.ts"],
      n_web: ["src/web.ts"],
      n_api: ["src/api.ts"],
      n_db: ["src/db.ts"],
    });
    expect(result.model).toBe("test-model");
    expect(result.summary).toBe(
      "2 processes, 1 data store and 2 external entities, with 5 flows. 2 name their data from the file they cite; 2 are marked unproven and 1 names no data. 1 cited file was not shown: only 12 source files and the README fit, and other files are not read. The data names are written by test-model.",
    );
    await expect(validateMermaidSyntax(result.mermaid)).resolves.toMatchObject({
      valid: true,
    });
  });

  it("draws every connection of the map and no other", async () => {
    const result = await ready(build([]));
    const flows = result.mermaid
      .split("\n")
      .filter((line) => / -\.?->/.test(line))
      .map((line) =>
        line
          .replace(/\|.*\|/, "")
          .trim()
          .split(/ -\.?-> /),
      );
    expect(flows).toEqual(
      graph.edges.map((edge) => [`n_${edge.from}`, `n_${edge.to}`]),
    );
  });

  it("shows the model the cited source files, most cited first, and the README only when a connection cites it", async () => {
    const readSource = reader();
    await ready(build([], { readSource }));
    expect(readSource).toHaveBeenCalledWith(["src/web.ts", "src/api.ts"]);
    const prompt = mocks.generateStructuredOutput.mock.calls[0]![0]
      .userPrompt as string;
    expect(prompt).toContain(
      '3: Api (component) -> Stripe (component): "charges"; file: deploy/payments.yaml',
    );
    expect(prompt).toContain(
      '4: Api (component) -> Web (component): "replies"; file: none',
    );
    expect(prompt).toContain('FILE "README.md"\n# Shop');

    const noReadme = {
      ...graph,
      edges: graph.edges.filter((e) => e.evidencePath !== "README.md"),
    };
    mocks.generateStructuredOutput.mockClear();
    await ready(build([], { graph: noReadme }));
    expect(
      mocks.generateStructuredOutput.mock.calls[0]![0].userPrompt,
    ).not.toContain("# Shop");
  });

  it("does not show the README when the repository has more than one, since GitHub's text has no path", async () => {
    const result = await ready(
      build([{ connection: 0, data: "page request", file: "README.md" }], {
        pathTypes: new Map([...pathTypes, ["readme.rst", "blob" as const]]),
      }),
    );
    expect(
      mocks.generateStructuredOutput.mock.calls[0]![0].userPrompt,
    ).not.toContain("# Shop");
    expect(result.mermaid).toContain(
      'n_visitor -.->|"page request (unproven)"| n_web',
    );
  });

  it("does not show the README when GitHub may return the one in .github or docs", async () => {
    for (const other of [".github/README.md", "docs/readme.md"]) {
      mocks.generateStructuredOutput.mockClear();
      const result = await ready(
        build([{ connection: 0, data: "page request", file: "README.md" }], {
          pathTypes: new Map([...pathTypes, [other, "blob" as const]]),
        }),
      );
      expect(
        mocks.generateStructuredOutput.mock.calls[0]![0].userPrompt,
      ).not.toContain("# Shop");
      expect(result.mermaid).toContain(
        'n_visitor -.->|"page request (unproven)"| n_web',
      );
    }
  });

  it("quotes connection labels safely in the prompt", async () => {
    await ready(
      build([], {
        graph: {
          ...graph,
          edges: [edge("web", "api", 'calls "generate"\nnow', "src/web.ts")],
        },
      }),
    );
    expect(
      mocks.generateStructuredOutput.mock.calls[0]![0].userPrompt,
    ).toContain(
      '0: Web (component) -> Api (component): "calls \\"generate\\"\\nnow"; file: src/web.ts',
    );
  });

  it("marks a name unproven when the reader listed its file but the length cap cut its excerpt off", async () => {
    const readSource = vi.fn(
      async (paths: string[]): Promise<SourceContext> => ({
        text: 'FILE "src/web.ts"\nexport {}\nEND FILE\n\nFILE "src/api.ts" (partial excerpt)\nexport {}\nEND FILE\nconst',
        // The reader says the second block was cut, though its body has an END FILE line.
        completePaths: ["src/web.ts"],
        paths,
        unavailableCount: 0,
      }),
    );
    const result = await ready(
      build(
        [
          { connection: 1, data: "generation request", file: "src/web.ts" },
          { connection: 2, data: "diagram record", file: "src/api.ts" },
        ],
        { readSource },
      ),
    );
    expect(result.mermaid).toContain('n_web -->|"generation request"| n_api');
    expect(result.mermaid).toContain(
      'n_api -.->|"diagram record (unproven)"| n_db',
    );
  });

  it("marks a name unproven when its file did not fit in what the model was shown", async () => {
    const many: DiagramGraph = {
      groups: [],
      nodes: [node("a", "src/a.ts"), node("b", "src/b.ts")],
      edges: Array.from({ length: 14 }, (_, i) =>
        edge("a", "b", `step ${i}`, `src/f${i}.ts`),
      ),
    };
    const result = await ready(
      build(
        [
          { connection: 0, data: "first", file: "src/f0.ts" },
          { connection: 13, data: "last", file: "src/f13.ts" },
        ],
        { graph: many, readme: "" },
      ),
    );
    expect(result.mermaid).toContain('n_a -->|"first"| n_b');
    expect(result.mermaid).toContain('n_a -.->|"last (unproven)"| n_b');
    expect(result.summary).toContain("2 cited files were not shown");
  });

  it("shows a data store only when the map has a database", async () => {
    const result = await ready(
      build([], {
        graph: {
          ...graph,
          nodes: graph.nodes.map((n) => ({ ...n, shape: null })),
        },
      }),
    );
    expect(result.mermaid).not.toContain('[("');
    expect(result.summary).toMatch(
      /^3 processes, 0 data stores and 2 external entities/,
    );
  });

  it("keeps hostile names inside their labels", async () => {
    const result = await ready(
      build([
        {
          connection: 1,
          data: 'x"| n_web\nclick n_api "javascript:alert(1)" <b>&#58;',
          file: "src/web.ts",
        },
      ]),
    );
    // Cut to 48 characters and flattened to one quoted label: no new line, link or markup.
    expect(result.mermaid.split("\n")[7]).toBe(
      '  n_web -->|"x__ n_web click n_api _javascript:alert(1)_ _b__"| n_api',
    );
    expect(
      result.mermaid.split("\n").filter((l) => l.startsWith("  click ")),
    ).toHaveLength(3);
    expect(sanitizeMermaidSourceForRender(result.mermaid)).toBe(result.mermaid);
    await expect(validateMermaidSyntax(result.mermaid)).resolves.toMatchObject({
      valid: true,
    });
  });

  it("keeps a %%{ in a data name from starting a Mermaid directive", async () => {
    const result = await ready(
      build([
        { connection: 1, data: "usage %% stats %%{init}", file: "src/web.ts" },
      ]),
    );
    expect(result.mermaid).toContain(
      'n_web -->|"usage % stats %{init}"| n_api',
    );
    await expect(validateMermaidSyntax(result.mermaid)).resolves.toMatchObject({
      valid: true,
    });
  });

  it("is not available, without a model call, when the map gives nothing to name data from", async () => {
    const readSource = reader();
    const noEvidence = {
      ...graph,
      edges: graph.edges.map((e) => ({ ...e, evidencePath: undefined })),
    };
    expect(await build([], { graph: noEvidence, readSource })).toEqual({
      available: false,
      reason:
        "The stored map's connections cite no files, so there is nothing to name their data from. Maps made since SourceTour checks connections cite them.",
    });
    expect(await build([], { graph: { ...graph, edges: [] } })).toEqual({
      available: false,
      reason: "The stored map has no connections to show data on.",
    });
    const onlyConfig = {
      ...graph,
      edges: [edge("api", "stripe", "charges", "deploy/payments.yaml")],
    };
    expect(await build([], { graph: onlyConfig, readSource })).toEqual({
      available: false,
      reason:
        "None of the files the map's connections cite could be read, so there is nothing to name their data from.",
    });
    expect(readSource).not.toHaveBeenCalled();
    expect(mocks.generateStructuredOutput).not.toHaveBeenCalled();
  });
});
