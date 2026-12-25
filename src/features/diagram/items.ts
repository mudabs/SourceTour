import type { DiagramGraph } from "./graph";
import type { DiagramKindOption, DiagramKindRecord } from "./kinds";
import { diagramSourceLinks } from "./readout";
import { normalizeDiagramText } from "./text";

export interface DiagramItemFile {
  path: string;
  /** The stored link, at the revision the diagram was read at. Null when there is none: it is never made up here. */
  url: string | null;
}

/** One part of a diagram the reader can select: plain text, never markup. */
export interface DiagramItem {
  label: string;
  /** Where it belongs: its section of the map, or the diagram type. */
  context: string;
  lines: string[];
  /** The parts it is joined to, for the map. */
  connections?: string;
  files: DiagramItemFile[];
}

/** By the id the drawing gives each part, in the diagram's own order. */
export type DiagramItems = ReadonlyMap<string, DiagramItem>;

export const NO_ITEMS: DiagramItems = new Map();

/** The map's node ids in its Mermaid source (`src/server/generate/graph.ts`). */
const MAP_NODE = "node_";

/** The id the map's drawing gives a part of its graph. */
export function mapItemId(nodeId: string): string {
  return MAP_NODE + nodeId;
}

/** The graph's own id of a map part. */
export function mapNodeId(itemId: string): string {
  return itemId.slice(MAP_NODE.length);
}

/** The architecture map's parts; none for a map stored before graphs were. */
export function mapItems(
  graph: DiagramGraph | null | undefined,
  diagram: string,
  repository: string,
): DiagramItems {
  if (!graph) return NO_ITEMS;
  const [owner = "", repo = ""] = repository.split("/");
  const links = diagramSourceLinks(diagram, owner, repo);
  const text = (value: string | null) =>
    value ? normalizeDiagramText(value) : "";
  const labels = new Map(graph.nodes.map(({ id, label }) => [id, text(label)]));
  const groups = new Map(
    graph.groups.map(({ id, label }) => [id, text(label)]),
  );
  const names = (ids: string[]) =>
    [...new Set(ids.map((id) => labels.get(id)).filter(Boolean))].join(", ");
  return new Map(
    graph.nodes.map((node) => {
      const to = names(
        graph.edges.filter((e) => e.from === node.id).map((e) => e.to),
      );
      const from = names(
        graph.edges.filter((e) => e.to === node.id).map((e) => e.from),
      );
      return [
        mapItemId(node.id),
        {
          label: text(node.label) || node.id,
          context:
            (node.groupId && groups.get(node.groupId)) || text(node.type),
          lines: [text(node.description)].filter(Boolean),
          connections: to
            ? `Connects to ${to}`
            : from
              ? `Connected from ${from}`
              : undefined,
          files: node.path
            ? [{ path: node.path, url: links.get(node.id) ?? null }]
            : [],
        },
      ];
    }),
  );
}

/** The parts a diagram type stores; types that store none have no items. */
export function kindItems(
  kind: DiagramKindOption,
  record: DiagramKindRecord,
): DiagramItems {
  return new Map(
    Object.entries(record.parts ?? {}).map(([id, part], index) => [
      id,
      {
        // The index and the message buttons number the parts themselves.
        label: part.title.replace(new RegExp(`^${index + 1}\\. `), ""),
        context: kind.label,
        lines: part.lines,
        files: Object.hasOwn(record.evidence, id) ? record.evidence[id]! : [],
      },
    ]),
  );
}
