"use client";

import { Minus, Plus, ScanSearch } from "lucide-react";

const CONTROL =
  "flex h-9 items-center justify-center rounded-sm transition-colors duration-150 hover:bg-[hsl(var(--canvas-coal-wash))] disabled:cursor-not-allowed disabled:opacity-[0.38]";

interface MermaidDiagramToolbarProps {
  formattedZoom: string;
  isPanZoomReady: boolean;
  onFit: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
}

export function MermaidDiagramToolbar({
  formattedZoom,
  isPanZoomReady,
  onFit,
  onZoomIn,
  onZoomOut,
}: MermaidDiagramToolbarProps) {
  return (
    <div
      data-diagram-toolbar
      className="pointer-events-none absolute top-3 right-3 z-10"
    >
      {/* --accent colors the workspace's focus outline; dark green would vanish
          on charcoal. */}
      <div className="pointer-events-auto flex items-center gap-[3px] rounded-lg border border-[hsl(var(--canvas-coal-line))] bg-[hsl(var(--canvas-coal))] p-1.5 text-[hsl(var(--canvas-on-coal))] shadow-[var(--canvas-shadow-panel)] [--accent:hsl(var(--canvas-lime))]">
        <button
          type="button"
          aria-label="Zoom out"
          disabled={!isPanZoomReady}
          className={`${CONTROL} w-9`}
          onClick={onZoomOut}
        >
          <Minus size={17} aria-hidden="true" />
        </button>
        <div className="min-w-12 text-center font-mono text-xs font-semibold">
          {formattedZoom}
        </div>
        <button
          type="button"
          aria-label="Zoom in"
          disabled={!isPanZoomReady}
          className={`${CONTROL} w-9`}
          onClick={onZoomIn}
        >
          <Plus size={17} aria-hidden="true" />
        </button>
        <span
          aria-hidden="true"
          className="mx-1 h-5 w-px bg-[hsl(var(--canvas-coal-line))]"
        />
        <button
          type="button"
          disabled={!isPanZoomReady}
          className={`${CONTROL} gap-2 px-[11px] text-[13px] font-semibold`}
          onClick={onFit}
        >
          <ScanSearch size={16} aria-hidden="true" />
          Fit
        </button>
      </div>
    </div>
  );
}
