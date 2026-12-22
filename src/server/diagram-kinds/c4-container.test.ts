import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { DiagramGraph } from "~/features/diagram/graph";
import { sanitizeMermaidSourceForRender } from "~/features/diagram/mermaid-security";
import type { RepositoryPathType } from "~/server/generate/github";
import { validateMermaidSyntax } from "~/server/generate/mermaid";
import { buildC4Container } from "./c4-container";

const SHA = "a".repeat(40);

type Node = DiagramGraph["nodes"][number];
type Edge = DiagramGraph["edges"][number];

function node(id: string, extra: Partial<Node> = {}): Node {
  return {
    id,
    label: id,
    type: "Worker",
    description: null,
    groupId: null,
    path: null,
    shape: null,
    ...extra,
  };
}

function edge(from: string, to: string, extra: Partial<Edge> = {}): Edge {
  return { from, to, label: null, description: null, style: null, ...extra };
}

const pathTypes = new Map<string, RepositoryPathType>([
  ["src/api", "tree"],
  ["src/api/route.ts", "blob"],
  ["prisma/schema.prisma", "blob"],
]);

function build(graph: DiagramGraph | null) {
  return buildC4Container({
    repository: "acme/shop",
    ref: SHA,
    graph,
    pathTypes,
  });
}

function mermaidOf(result: ReturnType<typeof buildC4Container>): string {
  if (!result.available) throw new Error(result.reason);
  return result.mermaid;
}

describe("C4 container diagram", () => {
  it("redraws the map's groups, parts and connections in C4 style", async () => {
    const result = build({
      groups: [
        { id: "api", label: "API layer", description: null },
        { id: "empty", label: "Nothing here", description: null },
      ],
      nodes: [
        node("server", {
          label: "API server",
          type: "Next.js route",
          description: "Handles requests",
          groupId: "api",
          path: "src/api",
        }),
        node("db", {
          label: "Database",
          type: "Postgres",
          path: "prisma/schema.prisma",
          shape: "database",
        }),
        node("stripe", { label: "Stripe", type: "Payments API" }),
      ],
      edges: [
        edge("server", "db", {
          label: "reads and writes",
          evidencePath: "src/api/route.ts",
        }),
        edge("server", "stripe", { label: "charges", evidencePath: null }),
        edge("db", "server", {
          style: "dashed",
          evidencePath: "src/api/route.ts",
        }),
      ],
    });

    const tree = `https://github.com/acme/shop/tree/${SHA}/src/api`;
    const blob = `https://github.com/acme/shop/blob/${SHA}/prisma/schema.prisma`;
    expect(result).toEqual({
      available: true,
      model: null,
      mermaid: [
        "flowchart TD",
        '  subgraph system["acme/shop<br/>[Software system]"]',
        '    subgraph b_api["API layer"]',
        '      n_server["API server<br/>[Container: Next.js route]<br/>Handles requests"]',
        "    end",
        "    style b_api stroke-dasharray:6 4",
        '    n_db[("Database<br/>[Container: Postgres]")]',
        "  end",
        '  n_stripe["Stripe<br/>[Payments API]"]',
        '  n_server -->|"reads and writes"| n_db',
        '  n_server -.->|"charges (inferred)"| n_stripe',
        "  n_db -.-> n_server",
        `  click n_server "${tree}"`,
        `  click n_db "${blob}"`,
      ].join("\n"),
      summary:
        "2 parts inside acme/shop, 1 outside it, 3 connections. 1 has no file cited and is marked inferred.",
      evidence: {
        n_server: ["src/api"],
        n_db: ["prisma/schema.prisma"],
        e0: ["src/api/route.ts"],
        e2: ["src/api/route.ts"],
      },
    });
    const mermaid = mermaidOf(result);
    expect(sanitizeMermaidSourceForRender(mermaid)).toBe(mermaid);
    expect(await validateMermaidSyntax(mermaid)).toMatchObject({ valid: true });
  });

  it("draws every part and connection of the map, and nothing else", () => {
    const nodes = Array.from({ length: 12 }, (_, i) =>
      node(`p${i}`, { groupId: i % 3 ? `g${i % 3}` : null }),
    );
    const edges = nodes.slice(1).map((n, i) => edge(`p${i}`, n.id));
    const mermaid = mermaidOf(
      build({
        groups: [
          { id: "g1", label: "One", description: null },
          { id: "g2", label: "Two", description: null },
        ],
        nodes,
        edges,
      }),
    );
    const drawn = [...mermaid.matchAll(/^\s*n_(\w+)\[/gm)].map((m) => m[1]);
    expect(drawn.sort()).toEqual(nodes.map((n) => n.id).sort());
    const arrows = [
      ...mermaid.matchAll(/n_(\w+) -\.?->(?:\|[^|]*\|)? n_(\w+)/g),
    ];
    expect(arrows.map((m) => `${m[1]}>${m[2]}`)).toEqual(
      edges.map((e) => `${e.from}>${e.to}`),
    );
  });

  it("keeps a part with no file outside the system, even when its group has parts inside", async () => {
    const mermaid = mermaidOf(
      build({
        groups: [
          { id: "pay", label: "Payments", description: null },
          { id: "ext", label: "Outside", description: null },
        ],
        nodes: [
          node("checkout", { groupId: "pay", path: "src/api" }),
          node("stripe", { groupId: "pay" }),
          node("mail", { groupId: "ext" }),
        ],
        edges: [edge("checkout", "stripe")],
      }),
    );
    expect(mermaid.split("\n").slice(0, 10)).toEqual([
      "flowchart TD",
      '  subgraph system["acme/shop<br/>[Software system]"]',
      '    subgraph b_pay["Payments"]',
      '      n_checkout["checkout<br/>[Container: Worker]"]',
      "    end",
      "    style b_pay stroke-dasharray:6 4",
      "  end",
      '  n_stripe["stripe<br/>[Worker]"]',
      '  n_mail["mail<br/>[Worker]"]',
      "  n_checkout --> n_stripe",
    ]);
    expect(await validateMermaidSyntax(mermaid)).toMatchObject({ valid: true });
  });

  it("marks nothing inferred on a map made before connections were checked", () => {
    const result = build({
      groups: [],
      nodes: [node("a"), node("b")],
      edges: [edge("a", "b", { label: "calls" })],
    });
    expect(mermaidOf(result)).toContain('n_a -->|"calls"| n_b');
    expect(mermaidOf(result)).not.toContain("inferred");
    expect(result).toMatchObject({
      summary:
        "0 parts inside acme/shop, 2 outside it, 1 connection. The map was made before SourceTour checked connections against the code, so none are marked.",
    });
  });

  it("keeps hostile labels inside their quotes", async () => {
    const hostile =
      'x", $link="https://evil.example") ; #9; `tick` & <b>|\nend';
    const mermaid = mermaidOf(
      build({
        groups: [{ id: "g", label: hostile, description: null }],
        nodes: [
          node("a", {
            label: hostile,
            type: hostile,
            description: hostile,
            groupId: "g",
            path: "src/api",
          }),
          node("b"),
        ],
        edges: [edge("a", "b", { label: hostile, evidencePath: null })],
      }),
    );
    expect(sanitizeMermaidSourceForRender(mermaid)).toBe(mermaid);
    expect(await validateMermaidSyntax(mermaid)).toMatchObject({ valid: true });
    expect(mermaid).not.toMatch(/evil\.example"|`|<b>|&|#|;/);
    expect(mermaid).toContain(
      'n_a["x_, $link=_https://evil.example_) _ _9_ _tick_ _ _b__ end<br/>',
    );
  });

  it("links only parts whose path is in the repository now", () => {
    const result = build({
      groups: [],
      nodes: [
        node("a", { path: "src/gone.ts" }),
        node("b", { groupId: "missing" }),
      ],
      edges: [],
    });
    const mermaid = mermaidOf(result);
    expect(mermaid).not.toContain("click");
    // Its file is gone, but the map still places it inside; only its link is left out.
    expect(mermaid).toContain('    n_a["a<br/>[Container: Worker]"]');
    expect(mermaid).toContain('  n_b["b<br/>[Worker]"]');
    expect(result).toMatchObject({ evidence: {} });
  });

  it("leaves out kinds too generic to say anything", () => {
    const mermaid = mermaidOf(
      build({
        groups: [],
        nodes: [
          node("a", { type: "component", path: "src/api" }),
          node("b", { type: "Service" }),
        ],
        edges: [],
      }),
    );
    expect(mermaid).toContain('    n_a["a<br/>[Container]"]');
    expect(mermaid).toContain('  n_b["b"]');
  });

  it("cuts long descriptions at a word", () => {
    const description = `${"word ".repeat(30)}end`;
    const mermaid = mermaidOf(
      build({ groups: [], nodes: [node("a", { description })], edges: [] }),
    );
    expect(mermaid).toContain(`<br/>${"word ".repeat(18).trim()}…"]`);
  });

  it("is not available without a stored graph", () => {
    expect(build(null)).toEqual({
      available: false,
      reason: "The stored map has no parts to redraw.",
    });
  });
});
