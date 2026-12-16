import "server-only";

import type { DiagramGraph } from "~/features/diagram/graph";
import type { RepositoryPathType } from "~/server/generate/github";
import { genericNodeTypes } from "~/server/generate/graph";
import type { DiagramKindBuild, DiagramKindDefinition } from "./kinds";
import { plainLabel as label } from "./mermaid-text";

/** Longer part descriptions are cut, so a box stays readable. */
const MAX_DESCRIPTION = 90;

function shortDescription(text: string | null): string | null {
  const value = text?.replace(/\s+/g, " ").trim();
  if (!value) return null;
  if (value.length <= MAX_DESCRIPTION) return value;
  const cut = value.slice(0, MAX_DESCRIPTION);
  return `${cut.slice(0, cut.lastIndexOf(" ") > 0 ? cut.lastIndexOf(" ") : cut.length)}…`;
}

export function pathUrl(
  repository: string,
  ref: string,
  path: string,
  type: RepositoryPathType,
): string {
  const encode = (value: string) =>
    value.split("/").map(encodeURIComponent).join("/");
  return `https://github.com/${repository}/${type}/${encode(ref)}/${encode(path)}`;
}

export function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

/** The system both C4 diagrams draw: the repository, under its own name. */
export function systemLabel(repository: string): string {
  return `${label(repository)}<br/>[Software system]`;
}

/** A map part with a file belongs to the system; one without, such as a visitor or an outside service, does not. */
export function insideSystem(node: DiagramGraph["nodes"][number]): boolean {
  return Boolean(node.path?.trim());
}

/**
 * The stored architecture map in C4 container style, drawn as a flowchart: Mermaid's own C4 diagrams draw no links
 * and ignore the site's dark theme. One boundary is the system, holding every part with a file, and the map's groups
 * are boundaries within it. A part with a file is a container labelled with its kind; one without is drawn outside
 * the system, labelled with its kind alone. A connection with no file cited is dashed and marked
 * inferred, as the map's connection list says; maps made before connections were checked mark none.
 */
export function buildC4Container(params: {
  /** owner/repo */
  repository: string;
  ref: string;
  graph: DiagramGraph | null;
  pathTypes: ReadonlyMap<string, RepositoryPathType>;
}): DiagramKindBuild {
  const { graph, pathTypes } = params;
  if (!graph?.nodes.length) {
    return {
      available: false,
      reason: "The stored map has no parts to redraw.",
    };
  }

  const groupIds = new Set(graph.groups.map((group) => group.id));
  const checked = graph.edges.some((edge) => edge.evidencePath !== undefined);
  const edges = graph.edges;

  const box = (node: DiagramGraph["nodes"][number]) => {
    const type = genericNodeTypes.has(node.type.trim().toLowerCase())
      ? null
      : node.type.trim();
    const kind = node.path
      ? `[Container${type ? `: ${type}` : ""}]`
      : type && `[${type}]`;
    const text = [node.label, kind, shortDescription(node.description)]
      .filter((part): part is string => Boolean(part))
      .map(label)
      .join("<br/>");
    return node.shape === "database"
      ? `n_${node.id}[("${text}")]`
      : `n_${node.id}["${text}"]`;
  };

  const inside = graph.nodes.filter(insideSystem);
  const outside = graph.nodes.filter((node) => !insideSystem(node));
  const lines = ["flowchart TD"];
  if (inside.length) {
    lines.push(`  subgraph system["${systemLabel(params.repository)}"]`);
    for (const group of graph.groups) {
      const members = inside.filter((node) => node.groupId === group.id);
      if (!members.length) continue;
      lines.push(`    subgraph b_${group.id}["${label(group.label)}"]`);
      for (const node of members) lines.push(`      ${box(node)}`);
      lines.push("    end");
      lines.push(`    style b_${group.id} stroke-dasharray:6 4`);
    }
    for (const node of inside) {
      if (!node.groupId || !groupIds.has(node.groupId))
        lines.push(`    ${box(node)}`);
    }
    lines.push("  end");
  }
  for (const node of outside) lines.push(`  ${box(node)}`);

  let inferred = 0;
  for (const edge of edges) {
    const unproven = checked && !edge.evidencePath?.trim();
    if (unproven) inferred += 1;
    const text = [edge.label?.trim(), unproven ? "(inferred)" : ""]
      .filter(Boolean)
      .join(" ");
    const arrow = unproven || edge.style === "dashed" ? "-.->" : "-->";
    lines.push(
      text
        ? `  n_${edge.from} ${arrow}|"${label(text)}"| n_${edge.to}`
        : `  n_${edge.from} ${arrow} n_${edge.to}`,
    );
  }

  const evidence: Record<string, string[]> = {};
  for (const node of graph.nodes) {
    const type = node.path ? pathTypes.get(node.path) : undefined;
    if (!node.path || !type) continue;
    lines.push(
      `  click n_${node.id} "${pathUrl(params.repository, params.ref, node.path, type)}"`,
    );
    evidence[`n_${node.id}`] = [node.path];
  }
  edges.forEach((edge, index) => {
    const path = edge.evidencePath?.trim();
    if (path) evidence[`e${index}`] = [path];
  });

  const summary = [
    `${plural(inside.length, "part")} inside ${params.repository}, ${outside.length} outside it, ${plural(edges.length, "connection")}.`,
    checked
      ? inferred
        ? `${inferred} ${inferred === 1 ? "has" : "have"} no file cited and ${inferred === 1 ? "is" : "are"} marked inferred.`
        : "Every connection cites a file."
      : "The map was made before SourceTour checked connections against the code, so none are marked.",
  ].join(" ");

  return {
    available: true,
    model: null,
    mermaid: lines.join("\n"),
    summary,
    evidence,
  };
}

export const c4Container: DiagramKindDefinition = {
  id: "c4-container",
  // 1 was made only during development, showing generic kinds like "component"; 2 had no system boundary.
  version: 3,
  usesModel: false,
  build: async ({ repository, map, github }) =>
    buildC4Container({
      repository,
      ref: github.ref,
      graph: map.graph,
      pathTypes: github.pathTypes,
    }),
};
