import type { DiagramKindOption } from "~/features/diagram/kinds";

/** One row of the diagram list. The architecture map is the null option. */
interface DiagramRow {
  option: DiagramKindOption | null;
  label: string;
  /** SVG path data on a 24 × 24 grid. */
  icon: string;
}

export interface DiagramGroup {
  label: string;
  rows: DiagramRow[];
}

const MAP = "map";

/** The order, groups and icons of the design. Labels come from the registry. */
const GROUPS: ReadonlyArray<{
  label: string;
  icons: Readonly<Record<string, string>>;
}> = [
  {
    label: "System",
    icons: {
      [MAP]: "M9 3h6v5H9zm-7 13h7v5H2zm13 0h7v5h-7zM12 8v4m-7 4v-4h14v4",
      "c4-context":
        "M9 12a3 3 0 1 0 6 0 3 3 0 1 0-6 0M4 12a8 8 0 0 0 14 5M20 12A8 8 0 0 0 6 7M1 12h6m10 0h6",
      "c4-container":
        "M3.5 7 12 2l8.5 5v10L12 22l-8.5-5zM3.5 7l8.5 5 8.5-5M12 12v10",
      deployment: "M3 3h18v7H3zM3 14h18v7H3zM7 6.5h.5M7 17.5h.5",
    },
  },
  {
    label: "Code",
    icons: {
      folders: "M3 5h7l2 2h9v12H3zM3 10h18",
      imports: "M3 4h6v6H3zm12 10h6v6h-6zM9 7h9v4m-3 6H6v-4",
      class: "M3 3h18v18H3zM3 9h18M3 15h18M7 6h4M7 12h9M7 18h6",
    },
  },
  {
    label: "Data",
    icons: {
      erd: "M3 4h18v16H3zM3 9h18m-18 5h18M10 9v11",
      "data-flow": "M3 8h15l-4-4m4 4-4 4m7 4H6l4-4m-4 4 4 4",
    },
  },
  {
    label: "Behavior",
    icons: {
      "use-case":
        "M9 7a3 3 0 1 1-6 0 3 3 0 1 1 6 0M1 19q1-7 5-7 5 0 6 7M14 7h8m-7 5h7m-5 5h5",
      sequence: "M4 4v16M20 4v16M4 8h12l-3-3m3 3-3 3M20 16H8l3-3m-3 3 3 3",
      activity:
        "M12 2l5 5-5 5-5-5zM7 7H4v10h4m-3-3 3 3-3 3m12-13h3v10h-4m3-3-3 3 3 3",
      "state-machine":
        "M13 6a4 4 0 1 1-8 0 4 4 0 1 1 8 0M20 18a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 10v4q0 4 4 4h1m-2-2 2 2-2 2M16 6h1q3 0 3 3v2",
    },
  },
];

const OTHER_ICON = "M3 3h18v18H3z";

/** The map and the offered types in display order, without empty groups. A
    type nobody placed yet is listed last, under Other, rather than lost. */
export function groupDiagrams(
  kinds: readonly DiagramKindOption[],
): DiagramGroup[] {
  const left = new Map(kinds.map((option) => [option.id, option]));
  const groups = GROUPS.map(({ label, icons }) => ({
    label,
    rows: Object.entries(icons).flatMap(([id, icon]): DiagramRow[] => {
      if (id === MAP)
        return [{ option: null, label: "Architecture map", icon }];
      const option = left.get(id);
      left.delete(id);
      return option ? [{ option, label: option.label, icon }] : [];
    }),
  }));
  const other = [...left.values()].map((option) => ({
    option,
    label: option.label,
    icon: OTHER_ICON,
  }));
  return [...groups, { label: "Other", rows: other }].filter(
    ({ rows }) => rows.length,
  );
}
