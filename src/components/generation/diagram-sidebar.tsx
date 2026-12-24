"use client";

import { useId, useMemo, useState } from "react";
import { Check, ChevronDown, PanelLeft } from "lucide-react";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "~/components/ui/tooltip";
import type { DiagramKindOption } from "~/features/diagram/kinds";
import { groupDiagrams } from "./diagram-groups";
import styles from "./sidebar.module.css";

/** The diagram list: grouped, or folded to a rail of icons. On phones both are
    ignored and the rows are one line to swipe (sidebar.module.css). */
export function DiagramSidebar({
  kinds,
  selected,
  disabled,
  onSelect,
}: {
  kinds: readonly DiagramKindOption[];
  /** The type on the stage; null is the architecture map. */
  selected: DiagramKindOption | null;
  disabled: boolean;
  onSelect: (option: DiagramKindOption | null) => void;
}) {
  const groups = useMemo(() => groupDiagrams(kinds), [kinds]);
  // Kept apart, so opening the rail brings the folded groups back as they were.
  const [rail, setRail] = useState(false);
  const [folded, setFolded] = useState<readonly string[]>([]);
  const id = useId();
  const railLabel = rail ? "Expand diagrams" : "Collapse diagrams";
  const railTip = (text: string) =>
    rail && (
      <TooltipContent side="right" sideOffset={12} className={styles.tip}>
        {text}
      </TooltipContent>
    );
  return (
    <TooltipProvider delayDuration={200}>
      <nav
        className={`neo-panel ${styles.nav}`}
        aria-label="Diagrams"
        data-rail={rail}
      >
        <div className={styles.top}>
          <p className={styles.title}>Diagrams</p>
          <span className={styles.count}>
            {groups.reduce((total, { rows }) => total + rows.length, 0)}
          </span>
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                className={styles.toggle}
                aria-label={railLabel}
                aria-expanded={!rail}
                aria-controls={id}
                onClick={() => setRail(!rail)}
              >
                <PanelLeft size={18} aria-hidden="true" />
              </button>
            </TooltipTrigger>
            {railTip(railLabel)}
          </Tooltip>
        </div>
        <div id={id} className={styles.groups}>
          {groups.map(({ label, rows }) => {
            const open = !folded.includes(label);
            const current = rows.some(
              ({ option }) => option?.id === selected?.id,
            );
            return (
              <div
                key={label}
                role="group"
                aria-label={label}
                className={styles.group}
                data-folded={!open}
              >
                <button
                  type="button"
                  className={styles.fold}
                  aria-expanded={open}
                  aria-controls={`${id}-${label}`}
                  onClick={() =>
                    setFolded(
                      open
                        ? [...folded, label]
                        : folded.filter((name) => name !== label),
                    )
                  }
                >
                  {label}
                  {!open && current && (
                    <span className={styles.current}>
                      <span className="sr-only">, has the current diagram</span>
                    </span>
                  )}
                  <ChevronDown size={14} aria-hidden="true" />
                </button>
                <div id={`${id}-${label}`} className={styles.rows}>
                  {rows.map(({ option, label: name, icon }) => {
                    const pressed = option?.id === selected?.id;
                    return (
                      <Tooltip key={option?.id ?? "map"}>
                        <TooltipTrigger asChild>
                          <button
                            type="button"
                            className={styles.row}
                            disabled={disabled}
                            aria-pressed={pressed}
                            onClick={() => {
                              if (!pressed) onSelect(option);
                            }}
                          >
                            <svg
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth={1.75}
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              aria-hidden="true"
                            >
                              <path d={icon} />
                            </svg>
                            <span className={styles.label}>{name}</span>
                            {pressed && (
                              <Check
                                className={styles.check}
                                strokeWidth={2.5}
                                aria-hidden="true"
                              />
                            )}
                          </button>
                        </TooltipTrigger>
                        {railTip(name)}
                      </Tooltip>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </nav>
    </TooltipProvider>
  );
}
