"use client";

import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { Check, ChevronDown, Map as MapIcon, Scan } from "lucide-react";

import {
  getSvgDimensions,
  type DiagramSection,
} from "~/components/mermaid-diagram-helpers";
import { standaloneSvg } from "~/features/diagram/export";
import styles from "./mermaid-diagram-navigator.module.css";

/** The drawing as a picture: a copy in the page would repeat its ids. */
function overviewOf(svgElement: SVGSVGElement) {
  const { width, height } = getSvgDimensions(svgElement);
  return {
    ratio: width / height,
    src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
      standaloneSvg(svgElement, width, height, 1),
    )}`,
  };
}

/** Where the view is in the drawing, and the way to its other sections. */
export function MermaidDiagramNavigator({
  chartRef,
  diagramRef,
  frameRef,
  isPanZoomReady,
  section,
  sections,
  onFit,
  onOpen,
  onPoint,
  onSection,
}: {
  /** The drawing with its controls: using those leaves the navigator open. */
  chartRef: RefObject<HTMLElement | null>;
  diagramRef: RefObject<HTMLDivElement | null>;
  frameRef: RefObject<HTMLElement | null>;
  isPanZoomReady: boolean;
  section: number | null;
  sections: readonly DiagramSection[];
  onFit: () => void;
  /** The overview is in the page and can show what is in view. */
  onOpen: () => void;
  onPoint: (left: number, top: number) => void;
  onSection: (index: number) => void;
}) {
  const id = useId();
  const current = (section !== null && sections[section]?.label) || "Overview";
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [overview, setOverview] = useState<ReturnType<typeof overviewOf>>();

  const close = () => {
    if (container.current?.contains(document.activeElement))
      trigger.current?.focus({ preventScroll: true });
    setOpen(false);
  };
  // It covers most of a phone's drawing, so there it makes way for the result.
  const moved = () => {
    if (window.matchMedia?.("(max-width: 700px)").matches) close();
  };

  useEffect(() => {
    if (!open || !isPanZoomReady) return;
    const svgElement = diagramRef.current?.querySelector("svg");
    if (svgElement) setOverview(overviewOf(svgElement));
  }, [diagramRef, isPanZoomReady, open]);
  useEffect(() => {
    if (open && overview) onOpen();
  }, [onOpen, open, overview]);

  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => {
      if (
        event.target instanceof Node &&
        !chartRef.current?.contains(event.target)
      )
        setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      close();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [chartRef, open]);

  return (
    <div ref={container} className={styles.navigator}>
      <button
        ref={trigger}
        type="button"
        className={`neo-panel ${styles.trigger}`}
        disabled={!isPanZoomReady}
        aria-label={`Navigator: ${current}`}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        <MapIcon size={16} aria-hidden="true" />
        <span className={styles.current}>{current}</span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      {open && (
        <div
          id={id}
          role="group"
          aria-label="Navigator"
          className={`neo-panel ${styles.panel}`}
        >
          <div className={styles.heading}>
            <span>{sections.length > 0 ? "Sections" : "Overview"}</span>
            <button
              type="button"
              onClick={() => {
                onFit();
                moved();
              }}
            >
              <Scan size={13} aria-hidden="true" />
              Fit all
            </button>
          </div>
          {overview && (
            <div className={styles.preview}>
              <button
                type="button"
                className={styles.overview}
                style={{
                  aspectRatio: overview.ratio,
                  width: `min(100%, ${135 * overview.ratio}px)`,
                }}
                aria-label="Go to a place in the overview"
                onClick={(event) => {
                  const box = event.currentTarget.getBoundingClientRect();
                  // A key press has no place: it shows the whole drawing.
                  if (event.detail === 0) onFit();
                  else
                    onPoint(
                      (event.clientX - box.left) / box.width,
                      (event.clientY - box.top) / box.height,
                    );
                  moved();
                }}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={overview.src} alt="" draggable={false} />
                <i ref={frameRef} />
              </button>
            </div>
          )}
          {sections.map(({ label }, index) => (
            <button
              key={index}
              type="button"
              className={styles.section}
              aria-current={index === section}
              onClick={() => {
                onSection(index);
                moved();
              }}
            >
              <span aria-hidden="true">
                {String(index + 1).padStart(2, "0")}
              </span>
              {label}
              {index === section && <Check size={16} aria-hidden="true" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
