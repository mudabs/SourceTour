"use client";

import type { ReactNode, RefObject } from "react";
import { BookOpen, Clapperboard, Info, RotateCcw } from "lucide-react";
import { DiagramExport } from "./diagram-export";
import styles from "./shell.module.css";

export interface PanelToggle {
  id: string;
  open: boolean;
  toggle: () => void;
  disabled?: boolean;
}

function PanelButton({
  label,
  icon,
  panel,
  pending,
}: {
  label: string;
  icon: ReactNode;
  panel: PanelToggle;
  pending: boolean;
}) {
  return (
    <button
      type="button"
      className={styles.action}
      title={label}
      disabled={pending || panel.disabled}
      aria-expanded={panel.open}
      aria-controls={panel.id}
      onClick={panel.toggle}
    >
      {icon}
      <span className={styles.label}>{label}</span>
    </button>
  );
}

/** What can be done with the diagram on the stage, in one compact group. */
export function RepositoryToolbar({
  repository,
  view,
  diagram,
  detail,
  info,
  video,
  onRegenerate,
  regenerateDisabled,
  regenerateRef,
  getSvg,
  pending,
  undrawn = false,
  readme,
}: {
  repository: string;
  /** The type shown instead of the map. */
  view?: string;
  diagram: string;
  detail: PanelToggle & { label: string };
  info: PanelToggle;
  video?: PanelToggle;
  onRegenerate: () => void;
  regenerateDisabled: boolean;
  regenerateRef: RefObject<HTMLButtonElement | null>;
  getSvg: () => SVGSVGElement | null;
  pending: boolean;
  /** The type shown is loading, failed or not made: nothing to export, and Regenerate would remake the map instead. */
  undrawn?: boolean;
  readme?: { owner: string; repo: string };
}) {
  return (
    <div className={`neo-panel ${styles.toolbar}`}>
      <PanelButton
        label={detail.label}
        icon={<BookOpen size={15} aria-hidden="true" />}
        panel={detail}
        pending={pending}
      />
      {video && (
        <PanelButton
          label="Video"
          icon={<Clapperboard size={15} aria-hidden="true" />}
          panel={video}
          pending={pending}
        />
      )}
      <PanelButton
        label="Info"
        icon={<Info size={15} aria-hidden="true" />}
        panel={info}
        pending={pending}
      />
      <DiagramExport
        // Another type closes the menu and drops what it said about this one.
        key={view}
        repository={repository}
        diagram={diagram}
        getSvg={getSvg}
        disabled={pending || undrawn}
        readme={readme}
      />
      <button
        ref={regenerateRef}
        type="button"
        className={styles.action}
        disabled={regenerateDisabled || pending || undrawn}
        title={
          regenerateDisabled
            ? "Regeneration is disabled for example repositories."
            : undrawn
              ? "Open the architecture map to regenerate it."
              : view
                ? "Regenerate the architecture map"
                : "Regenerate"
        }
        onClick={onRegenerate}
      >
        <RotateCcw size={15} aria-hidden="true" />
        <span className={styles.label}>Regenerate</span>
      </button>
    </div>
  );
}
