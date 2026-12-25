"use client";

import { Minus, Plus, Scan, ScanEye } from "lucide-react";

const CONTROL =
  "flex h-9 items-center justify-center rounded-sm transition-colors duration-150 hover:bg-[hsl(var(--neo-subtle))] disabled:cursor-not-allowed disabled:opacity-[0.38]";

interface MermaidDiagramToolbarProps {
  formattedZoom: string;
  isPanZoomReady: boolean;
  onFit: () => void;
  onFocus: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
}

export function MermaidDiagramToolbar({
  formattedZoom,
  isPanZoomReady,
  onFit,
  onFocus,
  onZoomIn,
  onZoomOut,
}: MermaidDiagramToolbarProps) {
  return (
    // At the bottom of the workspace's board (shell.module.css), under any open
    // panel. The empty sides let a finger scroll the page.
    <div className="pointer-events-none absolute inset-x-0 bottom-0 flex justify-center">
      {/* --accent colors the workspace's focus outline; dark green would vanish
          on charcoal. */}
      <div className="neo-panel coal pointer-events-auto flex items-center gap-[3px] p-1.5 [--accent:hsl(var(--canvas-lime))]">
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
          className="mx-1 h-5 w-px bg-[hsl(var(--input))]"
        />
        <button
          type="button"
          disabled={!isPanZoomReady}
          className={`${CONTROL} gap-2 px-[11px] text-[13px] font-semibold`}
          onClick={onFit}
        >
          <Scan size={16} aria-hidden="true" />
          Fit map
        </button>
        <span
          aria-hidden="true"
          className="mx-1 h-5 w-px bg-[hsl(var(--input))]"
        />
        <button
          type="button"
          disabled={!isPanZoomReady}
          className={`${CONTROL} min-w-9 gap-2 px-[9px] text-[13px] font-semibold`}
          onClick={onFocus}
        >
          <ScanEye size={16} aria-hidden="true" />
          <span className="max-[700px]:sr-only">Focus</span>
        </button>
      </div>
    </div>
  );
}
