/**
 * Diagram types a repository page offers besides the architecture map (epic #19). Each type's own issue adds it
 * here and to the server registry (`src/server/diagram-kinds/kinds.ts`); until then the page shows only the map.
 */
export interface DiagramKindOption {
  id: string;
  label: string;
}

export const DIAGRAM_KIND_OPTIONS: readonly DiagramKindOption[] = [
  { id: "folders", label: "Folder map" },
  { id: "imports", label: "Import graph" },
];

interface DiagramKindEvidence {
  path: string;
  url: string;
}

/** One stored diagram of one type for one repository. */
export interface DiagramKindRecord {
  kind: string;
  version: number;
  repository: string;
  /** The architecture map this was built from; a newer map makes it stale. */
  diagramGeneratedAt: string;
  generatedAt: string;
  /** The commit (or branch) the repository was read at. */
  ref: string;
  /** The model that wrote it, or null when it was built without one. */
  model: string | null;
  mermaid: string;
  /** The files each diagram element comes from, keyed by element id. */
  evidence: Record<string, DiagramKindEvidence[]>;
}

export type DiagramKindResponse =
  | { status: "ready"; stale: boolean; record: DiagramKindRecord }
  | { status: "missing" }
  | { status: "unavailable"; reason: string };
