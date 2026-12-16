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
import type { TargetedFiles } from "~/server/generate/targeted-files";
import { buildC4Container } from "./c4-container";
import { buildC4Context, nameContextWithModel } from "./c4-context";

const node = (id: string, label: string, path: string | null) => ({
  id,
  label,
  type: "service",
  description: null,
  groupId: null,
  path,
  shape: null,
});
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
    node("visitor", "Shop visitor", null),
    node("web", "Web app", "app/page.tsx"),
    node("orders", "Order service", "lib/orders.ts"),
    node("stripe", "Stripe payments", null),
  ],
  edges: [
    edge("web", "orders", "app/page.tsx"),
    edge("orders", "stripe", "lib/pay.ts"),
  ],
};
const pathTypes = new Map(
  [
    "README.md",
    "app/page.tsx",
    "docker-compose.yml",
    "lib/orders.ts",
    "lib/pay.ts",
    "package.json",
  ].map((path) => [path, "blob" as const]),
);
const COMPOSE = `services:
  cache:
    image: redis:7
    environment:
      REDIS_PASSWORD: hunter2
`;

const reader = (complete?: string[]) =>
  vi.fn(async (paths: string[]): Promise<SourceContext> => ({
    text: paths
      .map((path) => `FILE "${path}"\nexport {}\nEND FILE`)
      .join("\n\n"),
    paths,
    completePaths: complete ?? paths,
    unavailableCount: 0,
  }));
const deployment = (
  files: TargetedFiles["files"] = [
    { path: "docker-compose.yml", text: COMPOSE },
  ],
) =>
  vi.fn(async (): Promise<TargetedFiles> => ({
    kind: "deployment",
    files,
    skipped: [],
    treeTruncated: false,
  }));

const element = (name: string, file: string, use = "", part = "") => ({
  part,
  name,
  use,
  file,
});
type Element = ReturnType<typeof element>;

function build(
  people: Element[],
  systems: Element[],
  overrides: Partial<Parameters<typeof buildC4Context>[0]> = {},
) {
  mocks.generateStructuredOutput.mockResolvedValue({
    output: { people, systems },
  });
  return buildC4Context({
    repository: "acme/shop",
    graph,
    pathTypes,
    readme: "# Shop",
    readSource: reader(),
    readDeployment: deployment(),
    nameContext: nameContextWithModel({ signal: new AbortController().signal }),
    ...overrides,
  });
}
async function ready(promise: ReturnType<typeof buildC4Context>) {
  const result = await promise;
  if (!result.available) throw new Error(result.reason);
  return result;
}
const prompt = () =>
  mocks.generateStructuredOutput.mock.calls[0]![0].userPrompt as string;

beforeEach(() => mocks.generateStructuredOutput.mockReset());

describe("C4 context diagram", () => {
  it("draws the repository as one system, and drops every user or outside system that cites no shown file", async () => {
    const result = await ready(
      build(
        [
          element("Customer", "README.md", "buys things", "visitor"),
          element("Administrator", "", "runs the shop"),
        ],
        [
          element("Stripe", "lib/pay.ts", "takes payments", "stripe"),
          element("Redis", "docker-compose.yml", "caches pages"),
          element("Sentry", "lib/sentry.ts", "reports errors"),
          element("redis", "docker-compose.yml", "again"),
        ],
      ),
    );

    expect(result.mermaid).toBe(
      [
        "flowchart TD",
        '  u0(["Shop visitor<br/>[Person]"])',
        '  system["acme/shop<br/>[Software system]"]',
        '  x0["Stripe payments<br/>[External system]"]',
        '  x1["Redis<br/>[External system]"]',
        '  u0 -->|"buys things"| system',
        '  system -->|"takes payments"| x0',
        '  system -->|"caches pages"| x1',
        "  style system stroke-width:3px",
      ].join("\n"),
    );
    expect(result.evidence).toEqual({
      u0: ["README.md"],
      x0: ["lib/pay.ts"],
      x1: ["docker-compose.yml"],
    });
    expect(result.parts?.x1).toEqual({
      title: "Redis (external system)",
      lines: [
        "caches pages",
        "Cites docker-compose.yml, which was shown to the model as the names it defines.",
      ],
    });
    expect(result.summary).toBe(
      "acme/shop as one system, with 1 kind of user and 2 outside systems, named by test-model. Each cites a file that was shown to the model; whether the file supports it is not checked. 2 more were left out for citing no shown file.",
    );
    await expect(validateMermaidSyntax(result.mermaid)).resolves.toMatchObject({
      valid: true,
    });
  });

  it("pairs with the container diagram: the same system, with the same parts inside and outside it", async () => {
    const context = await ready(
      build(
        [],
        [
          element("Order Service", "lib/orders.ts", "takes orders"),
          element("shop", "README.md", "itself"),
          element("Payments", "lib/pay.ts", "", "stripe"),
        ],
      ),
    );
    const container = buildC4Container({
      repository: "acme/shop",
      ref: "main",
      graph,
      pathTypes,
    });
    if (!container.available) throw new Error(container.reason);

    const system = 'system["acme/shop<br/>[Software system]"]';
    expect(context.mermaid).toContain(`  ${system}`);
    expect(container.mermaid).toContain(`  subgraph ${system}`);
    const inner = container.mermaid.split("\n  end")[0]!;
    expect(inner).toContain("Order service");
    expect(inner).not.toContain("Stripe payments");
    expect(context.mermaid).not.toMatch(/Order service/i);
    expect(context.mermaid).toContain("Stripe payments");
    expect(context.summary).toContain(
      "2 more were left out because the map has them inside the system.",
    );
  });

  it("shows the model names from deployment files, never their environment values", async () => {
    await ready(build([element("Customer", "README.md")], []));
    expect(prompt()).toContain('FILE "docker-compose.yml"\ncache');
    expect(prompt()).toContain("redis:7");
    expect(prompt()).not.toContain("hunter2");
    expect(prompt()).not.toContain("REDIS_PASSWORD");
  });

  it("reads the files behind outside connections before manifests and the rest, and lists what is inside and outside", async () => {
    const readSource = reader();
    await ready(build([element("Customer", "README.md")], [], { readSource }));
    expect(readSource).toHaveBeenCalledWith([
      "lib/pay.ts",
      "package.json",
      "app/page.tsx",
      "lib/orders.ts",
    ]);
    expect(prompt()).toContain("Order service, service");
    expect(prompt()).toContain("stripe: Stripe payments, service");
    expect(prompt()).toContain('FILE "README.md"\n# Shop');
  });

  it("drops one whose file was cut off by the reader's length cap", async () => {
    const result = await ready(
      build(
        [element("Customer", "README.md")],
        [element("Stripe", "lib/pay.ts")],
        { readSource: reader(["package.json"]) },
      ),
    );
    expect(result.mermaid).not.toContain("Stripe");
  });

  it("keeps hostile text inside its labels", async () => {
    const hostile = 'x"]\nclick system "javascript:alert(1)" %%{init <b>#59;|';
    const result = await ready(
      build(
        [element(hostile, "README.md", hostile)],
        [element(`y${hostile}`, "lib/pay.ts", hostile)],
      ),
    );
    expect(result.mermaid).not.toMatch(/^\s*click\b/m);
    expect(result.mermaid).not.toMatch(/%%|<b>|#|;/);
    expect(sanitizeMermaidSourceForRender(result.mermaid)).toBe(result.mermaid);
    await expect(validateMermaidSyntax(result.mermaid)).resolves.toMatchObject({
      valid: true,
    });
  });

  it("breaks a long repository name after its separators", async () => {
    const result = await ready(
      build([element("Customer", "README.md")], [], {
        repository: "prisma/nextjs-prisma-postgres-demo",
      }),
    );
    expect(result.mermaid).toContain(
      'system["prisma/nextjs-prisma-<br/>postgres-demo<br/>[Software system]"]',
    );
  });

  it("caps the people and systems, says so, and stacks many of them in columns", async () => {
    const many = (name: string) =>
      Array.from({ length: 30 }, (_, i) =>
        element(`${name} ${i}`, "README.md"),
      );
    const result = await ready(build(many("Person"), many("System")));
    expect(Object.keys(result.evidence)).toHaveLength(8 + 16);
    expect(result.mermaid).toMatch(/^flowchart LR\n/);
    expect(result.summary).toContain(
      "36 more were left out to keep the diagram readable.",
    );
  });

  it("works for a map made before parts were stored", async () => {
    const result = await ready(
      build([element("Customer", "README.md")], [], { graph: null }),
    );
    expect(result.mermaid).toContain("Customer");
  });

  it("is not available when nothing can be read or nothing cites a file", async () => {
    expect(
      await build([], [], {
        pathTypes: new Map(),
        readDeployment: deployment([]),
      }),
    ).toMatchObject({ available: false });
    expect(mocks.generateStructuredOutput).not.toHaveBeenCalled();
    expect(await build([element("Customer", "")], [])).toEqual({
      available: false,
      reason:
        "The model named no users or outside systems with a file that shows them. Making it again may give some.",
    });
  });
});
