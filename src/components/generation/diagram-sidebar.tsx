"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Check, ChevronDown, PanelLeft, X } from "lucide-react";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "~/components/ui/tooltip";
import type { DiagramKindOption } from "~/features/diagram/kinds";
import { groupDiagrams, type DiagramGroup } from "./diagram-groups";
import styles from "./sidebar.module.css";

/** Where sidebar.module.css shows the drawer instead of the sidebar. */
const PHONE = "(max-width: 700px)";

interface ListProps {
  groups: readonly DiagramGroup[];
  folded: readonly string[];
  onFold: (folded: readonly string[]) => void;
  /** The type on the stage; null is the architecture map. */
  selected: DiagramKindOption | null;
  disabled: boolean;
  onSelect: (option: DiagramKindOption | null) => void;
  /** Names the icons, where the rail shows nothing else. */
  tips?: boolean;
}

const tip = (text: string) => (
  <TooltipContent side="right" sideOffset={12} className={styles.tip}>
    {text}
  </TooltipContent>
);

function DiagramList({
  groups,
  folded,
  onFold,
  selected,
  disabled,
  onSelect,
  tips = false,
}: ListProps) {
  const id = useId();
  return groups.map(({ label, rows }) => {
    const open = !folded.includes(label);
    const current = rows.some(({ option }) => option?.id === selected?.id);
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
            onFold(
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
                    onClick={() => onSelect(option)}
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
                {tips && tip(name)}
              </Tooltip>
            );
          })}
        </div>
      </div>
    );
  });
}

/** Opens the phone drawer. Hidden where the sidebar shows. */
export function DiagramDrawerTrigger() {
  return (
    <Dialog.Trigger
      className={`neo-panel ${styles.trigger}`}
      aria-label="Show all diagrams"
    >
      <PanelLeft size={18} aria-hidden="true" />
    </Dialog.Trigger>
  );
}

/**
 * The diagram list: grouped, or folded to a rail of icons. On phones it is a
 * drawer instead (sidebar.module.css hides one or the other at 700px). The
 * Dialog.Root around the workspace holds whether the drawer is open.
 */
export function DiagramSidebar({
  kinds,
  selected,
  disabled,
  onSelect,
  drawerOpen,
  onDrawerClose,
}: Pick<ListProps, "selected" | "disabled" | "onSelect"> & {
  kinds: readonly DiagramKindOption[];
  drawerOpen: boolean;
  onDrawerClose: () => void;
}) {
  const groups = useMemo(() => groupDiagrams(kinds), [kinds]);
  // Kept apart, so opening the rail brings the folded groups back as they were.
  const [rail, setRail] = useState(false);
  // One choice for the sidebar and the drawer.
  const [folded, setFolded] = useState<readonly string[]>([]);
  const id = useId();
  const drawer = useRef<HTMLDivElement>(null);
  const railToggle = useRef<HTMLButtonElement>(null);
  // A screen that grows past the phone width has the sidebar again.
  useEffect(() => {
    if (!drawerOpen) return;
    const phone = window.matchMedia(PHONE);
    const check = () => {
      if (!phone.matches) onDrawerClose();
    };
    phone.addEventListener("change", check);
    return () => phone.removeEventListener("change", check);
  }, [drawerOpen, onDrawerClose]);
  // The type already on the stage keeps its camera and panel.
  const select = (option: DiagramKindOption | null) => {
    if (option?.id !== selected?.id) onSelect(option);
  };
  const list = { groups, folded, onFold: setFolded, selected, disabled };
  const count = (
    <span className={styles.count}>
      {groups.reduce((total, { rows }) => total + rows.length, 0)}
    </span>
  );
  const railLabel = rail ? "Expand diagrams" : "Collapse diagrams";
  return (
    <TooltipProvider delayDuration={200}>
      <nav
        className={`neo-panel ${styles.nav}`}
        aria-label="Diagrams"
        data-rail={rail}
      >
        <div className={styles.top}>
          <p className={styles.title}>Diagrams</p>
          {count}
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                ref={railToggle}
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
            {rail && tip(railLabel)}
          </Tooltip>
        </div>
        <div id={id} className={styles.groups}>
          <DiagramList {...list} onSelect={select} tips={rail} />
        </div>
      </nav>
      <Dialog.Overlay className={`dialog-overlay ${styles.veil}`} />
      <Dialog.Content
        ref={drawer}
        className={`neo-panel ${styles.drawer}`}
        aria-describedby={undefined}
        onOpenAutoFocus={(event) => {
          // Start at the current type, which also scrolls it into view.
          const row = drawer.current?.querySelector<HTMLElement>(
            '[data-folded="false"] [aria-pressed="true"]:enabled',
          );
          if (!row) return;
          event.preventDefault();
          row.focus();
        }}
        onCloseAutoFocus={(event) => {
          // The button that opened it is hidden on a wider screen.
          if (window.matchMedia(PHONE).matches) return;
          event.preventDefault();
          railToggle.current?.focus({ preventScroll: true });
        }}
      >
        <div className={styles.top}>
          <Dialog.Title className={styles.title}>Diagrams</Dialog.Title>
          {count}
          <Dialog.Close className={styles.toggle} aria-label="Close diagrams">
            <X size={18} aria-hidden="true" />
          </Dialog.Close>
        </div>
        <div className={styles.groups}>
          <DiagramList
            {...list}
            onSelect={(option) => {
              select(option);
              onDrawerClose();
            }}
          />
        </div>
      </Dialog.Content>
    </TooltipProvider>
  );
}
