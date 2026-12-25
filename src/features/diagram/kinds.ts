/**
 * Diagram types a repository page offers besides the architecture map (epic #19). Each type's own issue adds it
 * here and to the server registry (`src/server/diagram-kinds/kinds.ts`); until then the page shows only the map.
 */
export interface DiagramKindOption {
  id: string;
  label: string;
  /** One line on what the diagram shows, above it on the page. */
  description: string;
  /** The heading of the index of selectable parts, for kinds that store them. */
  partsLabel?: string;
  /** False when the parts cannot be selected in the drawn diagram, only by number and in the index (a sequence's messages). */
  partsInDiagram?: boolean;
}

export const DIAGRAM_KIND_OPTIONS: readonly DiagramKindOption[] = [
  {
    id: "folders",
    label: "Folder map",
    description:
      "The repository's folders and how many files each holds. Very deep or large parts are folded into counts.",
  },
  {
    id: "imports",
    label: "File dependencies",
    description:
      "Which code files use which: an arrow from A to B means A imports B. Drawn from the import lines in the files SourceTour read, without AI.",
  },
  {
    id: "c4-context",
    label: "C4 context",
    partsLabel: "People and systems",
    description:
      "The repository as one system, with the people who use it and the outside systems it talks to. AI names them from the README, package manifests, source files and the names in deployment files. Each must cite a file that was shown to the AI, or it is left out; whether the file supports it is not checked. Select one to see the file it cites.",
  },
  {
    id: "c4-container",
    label: "C4 containers",
    description:
      "The architecture map in C4 container style: the repository as one system holding every part with a file, its groups as dashed boundaries, and people and outside services around it. A connection with no file behind it is dashed and marked inferred.",
  },
  {
    id: "deployment",
    label: "Deployment",
    description:
      "Where and how the code runs: containers, services, ports, volumes, Workers and their bindings, and where CI deploys. Read from the repository's deployment files, without AI; each part sits under the file it comes from.",
  },
  {
    id: "erd",
    label: "Entity relationships",
    partsLabel: "Tables",
    description:
      "The data model: tables, their keys and how they relate, with cardinality where the schema states it. Prisma schemas and SQL are parsed without AI; ORM model files are read by AI, and each part must cite its file. Select a table to see its fields and files.",
  },
  {
    id: "data-flow",
    label: "Data flow",
    description:
      "What data moves along each of the map's connections. Processes (parts with code) have round ends, data stores (the map's databases) are cylinders and external entities (parts outside the repository) are square boxes. AI names the data from the file each connection cites. A name is dashed and marked unproven unless it cites that file and the file was shown to the AI; the names are not checked against the files' contents.",
  },
  {
    id: "sequence",
    label: "Sequence",
    partsLabel: "Messages",
    partsInDiagram: false,
    description:
      "One main flow, such as handling a request, as ordered messages between the map's parts. AI picks the flow from the map's story, which is made first if there is none. A message is source-cited, drawn solid, when it cites a file that was shown to the AI and belongs to one of its two parts or to a connection between them; any other is dashed and marked not source-cited. A citation does not show that a message happens or that the order is right. Select a message to see the file it cites.",
  },
  {
    id: "activity",
    label: "Activity",
    partsLabel: "Steps",
    description:
      "One main process, such as handling a request, step by step with its decisions and parallel branches, in one lane per part of the map. AI picks the process from the map and the files it cites. A step is source-cited, drawn solid, when it cites a file that was shown to the AI and belongs to its own part; any other is dashed and marked not source-cited. A citation does not show that a step happens or that the order is right. Select a step to see the file it cites.",
  },
  {
    id: "use-case",
    label: "Use cases",
    partsLabel: "Actors and use cases",
    description:
      "Who uses the system and what for. AI names the use cases from the README, routes, pages and commands. The note below says when they come mostly from the README. A use case is source-cited, drawn solid, when it cites a file that was shown to the AI; any other is dashed and marked not source-cited. Whether the file supports it is not checked. Select one to see the file it cites.",
  },
  {
    id: "state-machine",
    label: "State machine",
    partsLabel: "States",
    description:
      "The states of a stateful part of the system and what moves it between them. XState machines are parsed without AI. If there are none, AI reads one set of states from enums, reducers and stores; each state and transition must cite a file that names it, or it is left out. Select a state to see its transitions and file.",
  },
  {
    id: "class",
    label: "Class diagram",
    partsLabel: "Types",
    description:
      "Types and how they relate, from files that look like type or model files and source files the map cites, up to a limit; types declared elsewhere are not shown. TypeScript and JavaScript are parsed without AI; other languages are read by AI, and each type and relation must cite a file that names it, or it is left out. A hollow arrowhead points to the type that is extended or, dashed, implemented; an open one to a type that a field holds or, dashed, that the type is built from. A type too complex for its box is drawn as …. Select a type to see its fields in full, with the comments on them.",
  },
];

interface DiagramKindEvidence {
  path: string;
  url: string;
}

/** What the page shows when one diagram element is selected: plain text, never markup. */
export interface DiagramKindPart {
  title: string;
  lines: string[];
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
  /** A few sentences on what this diagram shows for the repository, or null. */
  summary: string | null;
  /** The files each diagram element comes from, keyed by element id. */
  evidence: Record<string, DiagramKindEvidence[]>;
  /** Details for selectable elements, keyed by element id; absent for kinds without them. */
  parts?: Record<string, DiagramKindPart>;
}

export type DiagramKindResponse =
  | { status: "ready"; stale: boolean; record: DiagramKindRecord }
  | { status: "missing" }
  | {
      status: "unavailable";
      reason: string;
      /** Set when the type needs the map's story and it is missing or explains an older map. */
      story?: "missing" | "stale";
    };
