import "server-only";

import { z } from "zod";
import {
  normalizeDiagramText,
  type DiagramGraph,
} from "~/features/diagram/graph";
import type { RepositoryPathType } from "~/server/generate/github";
import {
  getGenerationProvider,
  getModel,
} from "~/server/generate/model-config";
import { generateStructuredOutput } from "~/server/generate/openai";
import {
  isArchitectureSource,
  MAX_SOURCE_FILES,
} from "~/server/generate/repository-context";
import type { SourceContext } from "~/server/generate/source-context";
import { pathUrl, plural } from "./c4-container";
import type { DiagramKindBuild, DiagramKindDefinition } from "./kinds";
import { plainLabel as label } from "./mermaid-text";

/**
 * The stored map's connections as a data flow diagram. The flows are the map's connections and the shapes come from
 * the map: a database is a data store, a part with no file in the repository is an external entity, and every
 * other part is a process. One model call names the data each connection carries, shown the files the connections
 * cite. A name counts as proven only when it cites its connection's own file and that file was shown; any other is
 * drawn dashed and marked unproven.
 */

/** Characters of the README shown when a connection cites it. */
const MAX_README_CHARS = 8_000;
const MAX_DATA_LABEL = 48;
const README = /^readme(?:\.[\w-]+)?$/i;

const outputSchema = z.object({
  flows: z.array(
    z.object({
      connection: z.number().int(),
      data: z.string(),
      file: z.string(),
    }),
  ),
});

type NamedFlows = z.infer<typeof outputSchema>["flows"];
export type NameFlows = (
  prompt: string,
) => Promise<{ model: string; flows: NamedFlows }>;

const SYSTEM_PROMPT = `You name the data that moves along each connection of a software architecture map.
Rules:
- For each numbered connection, say in at most six words what kind of data moves along it, in either direction, such as "order details", "session cookie" or "rendered page".
- Name kinds of data, never values: copy no keys, tokens, addresses, names or other contents from the files.
- "file" is the path, exactly as given, of the file shown below where the data is visible. If no file shown shows it, you may still name the likely data, with "file" set to "".
- Leave out connections where you cannot tell.`;

export function nameFlowsWithModel(params: {
  apiKey?: string;
  signal: AbortSignal;
}): NameFlows {
  return async (prompt) => {
    const provider = getGenerationProvider({ apiKey: params.apiKey });
    const model = getModel(provider);
    const { output } = await generateStructuredOutput({
      provider,
      model,
      systemPrompt: SYSTEM_PROMPT,
      userPrompt: prompt,
      schema: outputSchema,
      schemaName: "sourcetour_data_flow",
      apiKey: params.apiKey,
      reasoningEffort: "low",
      signal: params.signal,
    });
    return { model, flows: output.flows };
  };
}

function wholeExcerpt(text: string, path: string) {
  const header = `FILE ${JSON.stringify(path)}`;
  for (const suffix of ["\n", " (partial excerpt)\n"]) {
    const start = text.indexOf(`${header}${suffix}`);
    if (start === 0 || (start > 0 && text[start - 1] === "\n"))
      return text.indexOf("\nEND FILE", start) !== -1;
  }
  return false;
}

export async function buildDataFlow(params: {
  /** owner/repo */
  repository: string;
  ref: string;
  graph: DiagramGraph | null;
  pathTypes: ReadonlyMap<string, RepositoryPathType>;
  readme: string;
  readSource: (paths: string[]) => Promise<SourceContext>;
  nameFlows: NameFlows;
}): Promise<DiagramKindBuild> {
  const { graph } = params;
  if (!graph?.edges.length) {
    return {
      available: false,
      reason: "The stored map has no connections to show data on.",
    };
  }

  // The files the connections cite, most cited first, as only some fit.
  const cited = new Map<string, number>();
  for (const edge of graph.edges) {
    const path = edge.evidencePath?.trim();
    if (path) cited.set(path, (cited.get(path) ?? 0) + 1);
  }
  if (!cited.size) {
    return {
      available: false,
      reason:
        "The stored map's connections cite no files, so there is nothing to name their data from. Maps made since SourceTour checks connections cite them.",
    };
  }
  const ranked = [...cited.keys()].sort(
    (a, b) => cited.get(b)! - cited.get(a)!,
  );
  const sources = ranked.filter(isArchitectureSource);
  const source = sources.length ? await params.readSource(sources) : null;
  // The reader's final length cap can cut a listed file's excerpt off, so a
  // file counts as shown only when its whole block reached the model.
  const shown = new Set(
    (source?.paths ?? []).filter((path) => wholeExcerpt(source!.text, path)),
  );
  const files = shown.size ? [source!.text] : [];
  // GitHub gives the README's text but not its path, so it is shown only when
  // the repository has one README at its root.
  const readmes = [...params.pathTypes.keys()].filter((path) =>
    README.test(path),
  );
  const readme =
    readmes.length === 1 && cited.has(readmes[0]!) ? readmes[0] : null;
  if (readme && params.readme.trim()) {
    shown.add(readme);
    files.push(
      `FILE ${JSON.stringify(readme)}\n${params.readme.slice(0, MAX_README_CHARS)}\nEND FILE`,
    );
  }
  if (!shown.size) {
    return {
      available: false,
      reason:
        "None of the files the map's connections cite could be read, so there is nothing to name their data from.",
    };
  }

  const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
  const connections = graph.edges.map((edge, index) => {
    const end = (id: string) => {
      const node = nodes.get(id);
      return node ? `${node.label} (${node.type})` : id;
    };
    const says = edge.label ? `: ${JSON.stringify(edge.label)}` : "";
    const file = edge.evidencePath?.trim() || "none";
    return `${index}: ${end(edge.from)} -> ${end(edge.to)}${says}; file: ${file}`;
  });
  const named = await params.nameFlows(
    [
      "Connections (number: from -> to, what the map says, the file it cites):",
      ...connections,
      "",
      "Files:",
      ...files,
    ].join("\n"),
  );

  // One name per connection: the first given for it; numbers that are no connection are ignored.
  const flows = new Map<number, { data: string; proven: boolean }>();
  for (const flow of named.flows) {
    const edge = graph.edges[flow.connection];
    const data = normalizeDiagramText(flow.data)
      .slice(0, MAX_DATA_LABEL)
      .trim();
    if (!edge || flows.has(flow.connection) || !data) continue;
    const file = flow.file.trim();
    flows.set(flow.connection, {
      data,
      proven: file === edge.evidencePath?.trim() && shown.has(file),
    });
  }

  const role = (node: DiagramGraph["nodes"][number]) =>
    node.shape === "database" ? "store" : node.path ? "process" : "external";
  const lines = ["flowchart TD"];
  for (const node of graph.nodes) {
    const text = label(node.label);
    const kind = role(node);
    lines.push(
      kind === "store"
        ? `  n_${node.id}[("${text}")]`
        : kind === "process"
          ? `  n_${node.id}(["${text}"])`
          : `  n_${node.id}["${text}"]`,
    );
  }
  const evidence: Record<string, string[]> = {};
  let proven = 0;
  let unproven = 0;
  graph.edges.forEach((edge, index) => {
    const flow = flows.get(index);
    const ends = (arrow: string, text?: string) =>
      `  n_${edge.from} ${arrow}${text ? `|"${label(text)}"|` : ""} n_${edge.to}`;
    if (flow?.proven) {
      proven += 1;
      lines.push(ends("-->", flow.data));
      evidence[`e${index}`] = [edge.evidencePath!.trim()];
    } else if (flow) {
      unproven += 1;
      lines.push(ends("-.->", `${flow.data} (unproven)`));
    } else {
      lines.push(ends("-.->"));
    }
  });
  for (const node of graph.nodes) {
    const type = node.path ? params.pathTypes.get(node.path) : undefined;
    if (!node.path || !type) continue;
    lines.push(
      `  click n_${node.id} "${pathUrl(params.repository, params.ref, node.path, type)}"`,
    );
    evidence[`n_${node.id}`] = [node.path];
  }

  const count = (kind: string, one: string, many: string) => {
    const n = graph.nodes.filter((node) => role(node) === kind).length;
    return `${n} ${n === 1 ? one : many}`;
  };
  const unnamed = graph.edges.length - proven - unproven;
  const notShown = [...cited.keys()].filter((path) => !shown.has(path)).length;
  const summary = [
    `${count("process", "process", "processes")}, ${count("store", "data store", "data stores")} and ${count("external", "external entity", "external entities")}, with ${plural(graph.edges.length, "flow")}.`,
    `${proven} ${proven === 1 ? "names its" : "name their"} data from the file ${proven === 1 ? "it cites" : "they cite"}; ${unproven} ${unproven === 1 ? "is" : "are"} marked unproven${unnamed ? ` and ${unnamed} ${unnamed === 1 ? "names" : "name"} no data` : ""}.`,
    notShown
      ? `${plural(notShown, "cited file")} ${notShown === 1 ? "was" : "were"} not shown: only ${MAX_SOURCE_FILES} source files and the README fit, and other files are not read.`
      : "",
    `The data names are written by ${named.model}.`,
  ]
    .filter(Boolean)
    .join(" ");

  return {
    available: true,
    model: named.model,
    mermaid: lines.join("\n"),
    summary,
    evidence,
  };
}

export const dataFlow: DiagramKindDefinition = {
  id: "data-flow",
  version: 1,
  usesModel: true,
  build: ({ repository, map, github, readSource, apiKey, signal }) =>
    buildDataFlow({
      repository,
      ref: github.ref,
      graph: map.graph,
      pathTypes: github.pathTypes,
      readme: github.readme,
      readSource: (paths) => readSource(paths),
      nameFlows: nameFlowsWithModel({ apiKey, signal }),
    }),
};
