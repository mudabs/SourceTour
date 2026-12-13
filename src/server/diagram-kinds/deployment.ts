import "server-only";

import type { TargetedFiles } from "~/server/generate/targeted-files";
import { DeploymentGraph, parseDeploymentFile } from "./deployment-parsers";
import type { DiagramKindBuild, DiagramKindDefinition } from "./kinds";
import { plainLabel } from "./mermaid-text";

/** More parts than this stop being readable; the summary says when some were left out. */
export const MAX_DEPLOYMENT_NODES = 60;
const MAX_LINE = 60;

const line = (value: string) => {
  const label = plainLabel(value).trim();
  return label.length > MAX_LINE ? `${label.slice(0, MAX_LINE - 1)}…` : label;
};

function names(paths: string[]): string {
  return paths.length > 3
    ? `${paths.slice(0, 3).join(", ")} and ${paths.length - 3} more`
    : paths.join(", ");
}

function blobUrl(repository: string, ref: string, path: string): string {
  const encode = (value: string) =>
    value.split("/").map(encodeURIComponent).join("/");
  return `https://github.com/${repository}/blob/${encode(ref)}/${encode(path)}`;
}

/**
 * Where and how the repository runs, from the deployment files the targeted reader read: containers, services,
 * ports, volumes, Workers and their bindings, Kubernetes workloads, and the platforms CI deploys to. Each part is
 * grouped under and links to the file it is read from; nothing is drawn that no file states.
 */
export function buildDeploymentDiagram(params: {
  /** owner/repo */
  repository: string;
  ref: string;
  read: TargetedFiles;
}): DiagramKindBuild {
  const { read } = params;
  if (!read.files.length) {
    return {
      available: false,
      reason: read.skipped.length
        ? `${read.skipped.length} deployment files were found, but none could be read.`
        : "No deployment or infrastructure files were found.",
    };
  }

  const graph = new DeploymentGraph();
  const failed: string[] = [];
  const notDrawn: string[] = [];
  let checksOnly = 0;
  for (const file of read.files) {
    try {
      const result = parseDeploymentFile(graph, file.path, file.text);
      if (result === "unsupported") notDrawn.push(file.path);
      if (result === "checks-only") checksOnly += 1;
    } catch {
      failed.push(file.path);
    }
  }

  const all = [...graph.nodes.values()];
  const notes = [
    failed.length ? `Could not parse ${names(failed)}.` : "",
    notDrawn.length
      ? `Not drawn, in a format this diagram does not read: ${names(notDrawn)}.`
      : "",
    checksOnly === 1
      ? "1 CI workflow only checks the code and deploys nothing, so it is not drawn."
      : checksOnly
        ? `${checksOnly} CI workflows only check the code and deploy nothing, so they are not drawn.`
        : "",
    read.skipped.length
      ? `${read.skipped.length} more deployment files were not read (over the reader's budget or unreadable).`
      : "",
    read.treeTruncated
      ? "GitHub listed only part of the repository, so some files may be missing."
      : "",
  ].filter(Boolean);
  if (!all.length) {
    return {
      available: false,
      reason: [
        `${read.files.length} deployment files were read, but none describes a part this diagram draws.`,
        ...notes,
      ].join(" "),
    };
  }

  const nodes = all.slice(0, MAX_DEPLOYMENT_NODES);
  const ids = new Map(nodes.map((node, index) => [node.key, `n${index}`]));
  const files = [...new Set(nodes.map((node) => node.file))];
  const lines = ["flowchart TB"];
  files.forEach((file, index) => {
    lines.push(`  subgraph f${index}["${line(file)}"]`);
    for (const node of nodes.filter((candidate) => candidate.file === file)) {
      const text = [node.label, ...node.details].map(line).join("<br/>");
      lines.push(
        node.storage
          ? `    ${ids.get(node.key)}[("${text}")]`
          : `    ${ids.get(node.key)}["${text}"]`,
      );
    }
    lines.push("  end");
  });
  const edges = graph.edges.filter(
    (edge) => ids.has(edge.from) && ids.has(edge.to),
  );
  for (const edge of edges)
    lines.push(
      `  ${ids.get(edge.from)} -->|"${line(edge.label)}"| ${ids.get(edge.to)}`,
    );
  for (const node of nodes)
    lines.push(
      `  click ${ids.get(node.key)} "${blobUrl(params.repository, params.ref, node.file)}"`,
    );

  const evidence: Record<string, string[]> = {};
  for (const node of nodes) evidence[ids.get(node.key)!] = [node.file];
  edges.forEach((edge, index) => {
    evidence[`e${index}`] = [edge.file];
  });

  const plural = (count: number, word: string) =>
    `${count} ${word}${count === 1 ? "" : "s"}`;
  return {
    available: true,
    model: null,
    mermaid: lines.join("\n"),
    summary: [
      `${plural(nodes.length, "part")} from ${plural(files.length, "deployment file")}${
        nodes.length < all.length
          ? `; showing ${nodes.length} of ${all.length}`
          : ""
      }.`,
      ...notes,
    ].join(" "),
    evidence,
  };
}

export const deployment: DiagramKindDefinition = {
  id: "deployment",
  version: 1,
  usesModel: false,
  build: async ({ repository, github, readTargeted }) =>
    buildDeploymentDiagram({
      repository,
      ref: github.ref,
      read: await readTargeted("deployment"),
    }),
};
