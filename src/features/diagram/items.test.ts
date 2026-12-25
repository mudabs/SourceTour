import { describe, expect, it } from "vitest";
import type { DiagramGraph } from "./graph";
import { kindItems, mapItems, mapNodeId, NO_ITEMS } from "./items";

const node = (
  id: string,
  label: string,
  path: string | null = null,
  rest: Partial<DiagramGraph["nodes"][number]> = {},
) => ({
  id,
  label,
  type: "service",
  description: null,
  groupId: null,
  path,
  shape: null,
  ...rest,
});
const edge = (from: string, to: string) => ({
  from,
  to,
  label: null,
  description: null,
  style: null,
});
const graph: DiagramGraph = {
  groups: [{ id: "web", label: "Web app", description: null }],
  nodes: [
    node("page", "Handler", "src/a b.ts", {
      groupId: "web",
      description: "Shows the shop.",
    }),
    node("api", "Handler", "src/api.ts", { groupId: "gone" }),
    node("user", "Visitor"),
  ],
  edges: [edge("user", "page"), edge("page", "api"), edge("page", "api")],
};
const url = "https://github.com/acme/vault/blob/0123abc/src/a%20b.ts";
const diagram = [
  "flowchart TD",
  `click node_page "${url}"`,
  'click node_api "https://github.com/other/repo/blob/main/src/api.ts"',
].join("\n");

describe("the map's parts", () => {
  const items = mapItems(graph, diagram, "acme/vault");

  it("keeps parts with the same name apart, each with its own file", () => {
    expect([...items.keys()]).toEqual(["node_page", "node_api", "node_user"]);
    expect(mapNodeId("node_page")).toBe("page");
    expect(items.get("node_page")).toEqual({
      label: "Handler",
      context: "Web app",
      lines: ["Shows the shop."],
      connections: "Connects to Handler",
      files: [{ path: "src/a b.ts", url }],
    });
  });

  it("names a file without a link of this repository, but never makes one up", () => {
    expect(items.get("node_api")).toMatchObject({
      context: "service",
      connections: "Connected from Handler",
      files: [{ path: "src/api.ts", url: null }],
    });
    expect(items.get("node_user")).toMatchObject({ lines: [], files: [] });
  });

  it("has none for a map stored without its graph", () => {
    expect(mapItems(null, diagram, "acme/vault")).toBe(NO_ITEMS);
  });
});

describe("the parts of another type", () => {
  const kind = { id: "sequence", label: "Sequence", description: "" };
  const record = {
    kind: "sequence",
    version: 1,
    repository: "acme/vault",
    diagramGeneratedAt: "",
    generatedAt: "",
    ref: "main",
    model: null,
    mermaid: "",
    summary: null,
    evidence: { m2: [{ path: "a.ts", url: "https://github.com/x#L4-L9" }] },
  };

  it("drops the number the index shows, and keeps cited links as stored", () => {
    const items = kindItems(kind, {
      ...record,
      parts: {
        m1: { title: "1. A → B: 1. go", lines: ["Not source-cited."] },
        m2: { title: "7. odd", lines: [] },
      },
    });
    expect(items.get("m1")).toMatchObject({ label: "A → B: 1. go", files: [] });
    expect(items.get("m2")).toMatchObject({
      label: "7. odd",
      files: record.evidence.m2,
    });
  });

  it("has none for a type that stores none", () => {
    expect(kindItems(kind, record).size).toBe(0);
  });
});
