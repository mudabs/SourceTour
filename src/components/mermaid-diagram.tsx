"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import DOMPurify from "dompurify";
import mermaid from "mermaid";
import { useTheme } from "next-themes";

import { MermaidDiagramNavigator } from "~/components/mermaid-diagram-navigator";
import { MermaidDiagramToolbar } from "~/components/mermaid-diagram-toolbar";
import {
  createHiddenRenderTarget,
  withDomNodesSerializingSafely,
  ZOOM_STEP,
  type KeptViews,
} from "~/components/mermaid-diagram-helpers";
import {
  buildMermaidConfig,
  MERMAID_SVG_SANITIZE_OPTIONS,
  themeDiagramTones,
  withDiagramLayout,
} from "~/features/diagram/mermaid-config";
import {
  enforceSafeMermaidLinks,
  sanitizeMermaidSourceForRender,
} from "~/features/diagram/mermaid-security";
import { useMermaidViewport } from "~/hooks/use-mermaid-viewport";
import { cn } from "~/lib/utils";

/** The selected part. A new object is a new choice, also of the same part. */
export interface DiagramSelection {
  id: string;
  /** Brings the part into view: it was chosen outside the drawing. */
  reveal: boolean;
}
/** The parts a tour's step is about; one that is not drawn is left out. */
export interface DiagramStop {
  ids: readonly string[];
}

interface MermaidChartProps {
  chart: string;
  zoomingEnabled?: boolean;
  onRenderError?: (message: string) => void;
  onRenderComplete?: () => void;
  containerClassName?: string;
  diagramClassName?: string;
  backgroundColor?: string;
  fitToContainer?: boolean;
  /**
   * Diagram elements that can be selected, by the id the chart gives them (`e0` in `e0["User"]`), each with its
   * accessible name. They become buttons, by click or Enter and Space.
   */
  selectable?: ReadonlyMap<string, string>;
  selection?: DiagramSelection | null;
  /** Marks parts and brings them into view, and returns to where the reader was once there is no stop or selection. */
  stop?: DiagramStop | null;
  onSelect?: (id: string) => void;
  /** Where the reader left each drawing, kept while the page shows others. */
  views?: KeptViews;
}

/** The chart id inside a rendered node id: `<render id>-entity-e0-3`, `-flowchart-n1-4`, `-state-s2-5` and `-classId-c3-6` give e0, n1, s2, c3. */
function chartElementId(renderId: string, elementId: string): string | null {
  if (!elementId.startsWith(`${renderId}-`)) return null;
  return (
    /^(?:entity-|flowchart-|state-|classId-)?(.+)-\d+$/.exec(
      elementId.slice(renderId.length + 1),
    )?.[1] ?? null
  );
}

/**
 * A sequence's message `m2` (src/server/diagram-kinds/sequence.ts) as drawn:
 * its arrow, which Mermaid numbers from `i0`, and the text just before it.
 */
function drawnMessage(root: Element, id: string): Element[] {
  const number = /^m([1-9]\d*)$/.exec(id)?.[1];
  const arrow =
    number &&
    root.querySelector(`[data-et="message"][data-id="i${Number(number) - 1}"]`);
  if (!arrow) return [];
  const drawn = [arrow];
  for (
    let text = arrow.previousElementSibling;
    text?.classList.contains("messageText");
    text = text.previousElementSibling
  )
    drawn.unshift(text);
  return drawn;
}

const INTERACTIVE_FIT_PADDING = 24;
const PREVIEW_FIT_PADDING = 16;
const INTERACTIVE_VIEWER_PROPS = {
  "aria-label": "Interactive diagram viewer",
  role: "region",
  tabIndex: 0,
};

const MermaidChart = ({
  chart,
  zoomingEnabled = true,
  onRenderError,
  onRenderComplete,
  containerClassName,
  diagramClassName,
  backgroundColor,
  fitToContainer = false,
  selectable,
  selection = null,
  stop = null,
  onSelect,
  views,
}: MermaidChartProps) => {
  const reportedRenderErrorRef = useRef<string | null>(null);
  const [renderMessage, setRenderMessage] = useState<string | null>(null);
  const [renderVersion, setRenderVersion] = useState(0);
  const { resolvedTheme } = useTheme();
  const isDark = resolvedTheme === "dark";
  const fitPadding = zoomingEnabled
    ? INTERACTIVE_FIT_PADDING
    : fitToContainer
      ? PREVIEW_FIT_PADDING
      : 0;
  const {
    containerRef,
    diagramRef,
    disconnectResizeObserver,
    fitDiagram,
    focusDiagram,
    formattedZoom,
    frameRef,
    holdView,
    releaseView,
    returnToView,
    handleClickCapture,
    handleDragStart,
    handleKeyDown,
    handleLostPointerCapture,
    handlePointerCancel,
    handlePointerDown,
    handlePointerMove,
    handlePointerUp,
    interactionLayerRef,
    isPanZoomReady,
    paintOverview,
    prepareForRender,
    revealSelection,
    section,
    sections,
    showOverviewPoint,
    showSection,
    stepZoom,
  } = useMermaidViewport({
    fitPadding,
    fitToContainer,
    onRenderComplete,
    renderVersion,
    views,
    zoomingEnabled,
  });

  const reportRenderError = useEffectEvent((message: string) => {
    onRenderError?.(message);
  });
  const select = useEffectEvent((id: string) => onSelect?.(id));
  const renderIdRef = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    const baseConfig = buildMermaidConfig({ isDark, backgroundColor });

    const renderDiagram = async () => {
      const mermaidElement = diagramRef.current;
      if (!(mermaidElement instanceof HTMLDivElement)) return;

      setRenderMessage(null);
      prepareForRender(chart);
      mermaid.initialize(baseConfig);
      mermaidElement.removeAttribute("data-processed");
      const renderTarget = createHiddenRenderTarget(
        Math.round(
          mermaidElement.getBoundingClientRect().width ||
            containerRef.current?.getBoundingClientRect().width ||
            window.innerWidth,
        ),
      );

      try {
        const renderId = `sourcetour-${Math.random().toString(36).slice(2)}`;
        const safeChart = withDiagramLayout(
          themeDiagramTones(sanitizeMermaidSourceForRender(chart), isDark),
        );
        const { svg, bindFunctions } = await withDomNodesSerializingSafely(() =>
          mermaid.render(renderId, safeChart, renderTarget),
        );
        if (cancelled) return;

        mermaidElement.textContent = "";
        mermaidElement.innerHTML = DOMPurify.sanitize(
          svg,
          MERMAID_SVG_SANITIZE_OPTIONS,
        );
        enforceSafeMermaidLinks(mermaidElement);
        // Mermaid writes a tone's border as !important, which no style of the
        // page for a selected part could change.
        for (const shape of mermaidElement.querySelectorAll<SVGElement>(
          'g.node [style*="stroke"]',
        ))
          for (const name of ["stroke", "stroke-width"])
            shape.style.setProperty(name, shape.style.getPropertyValue(name));
        bindFunctions?.(mermaidElement);
        renderIdRef.current = renderId;
        setRenderVersion((currentVersion) => currentVersion + 1);
      } catch (error) {
        if (cancelled) return;
        console.error("Mermaid render failed:", error);
        const message =
          error instanceof Error
            ? error.message
            : "Unknown Mermaid render error.";
        setRenderMessage(`Mermaid render failed: ${message}`);
        const reportKey = `${chart}::${message}`;
        if (reportedRenderErrorRef.current !== reportKey) {
          reportedRenderErrorRef.current = reportKey;
          reportRenderError(message);
        }
      } finally {
        renderTarget.remove();
      }
    };

    void renderDiagram();

    return () => {
      cancelled = true;
      disconnectResizeObserver();
    };
  }, [
    backgroundColor,
    chart,
    containerRef,
    diagramRef,
    disconnectResizeObserver,
    isDark,
    prepareForRender,
  ]);

  // Selectable elements become buttons once each render is in the page.
  useEffect(() => {
    const root = diagramRef.current;
    const renderId = renderIdRef.current;
    if (!root || !renderId || !selectable?.size) return;
    const cleanups: (() => void)[] = [];
    for (const element of root.querySelectorAll<SVGGElement>("g.node[id]")) {
      const id = chartElementId(renderId, element.id);
      const name = id ? selectable.get(id) : undefined;
      if (!id || !name) continue;
      element.classList.add("selectable");
      // Selecting comes first: the part's details link to its file.
      const link = element.closest("a");
      const href = link?.getAttribute("href");
      link?.removeAttribute("href");
      element.setAttribute("role", "button");
      element.setAttribute("tabindex", "0");
      element.setAttribute("aria-label", name);
      element.dataset.selectableId = id;
      const onClick = () => select(id);
      const onKeyDown = (event: KeyboardEvent) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        event.stopPropagation();
        select(id);
      };
      element.addEventListener("click", onClick);
      element.addEventListener("keydown", onKeyDown);
      cleanups.push(() => {
        element.removeEventListener("click", onClick);
        element.removeEventListener("keydown", onKeyDown);
        element.classList.remove("selectable");
        if (link && href) link.setAttribute("href", href);
        for (const attribute of [
          "role",
          "tabindex",
          "aria-label",
          "aria-pressed",
          "data-selectable-id",
        ])
          element.removeAttribute(attribute);
      });
    }
    return () => cleanups.forEach((cleanup) => cleanup());
  }, [diagramRef, renderVersion, selectable]);

  useEffect(() => {
    const root = diagramRef.current;
    if (!root) return;
    const marked = selection ? drawnMessage(root, selection.id) : [];
    for (const element of root.querySelectorAll<SVGGElement>(
      "[data-selectable-id]",
    )) {
      const id = element.dataset.selectableId!;
      element.setAttribute("aria-pressed", String(id === selection?.id));
      if (id === selection?.id || stop?.ids.includes(id)) marked.push(element);
    }
    marked.forEach((element) => element.setAttribute("data-selected", ""));
    return () =>
      marked.forEach((element) => element.removeAttribute("data-selected"));
  }, [diagramRef, renderVersion, selection, selectable, stop]);

  // Once per choice: drawing again in other colors leaves the view alone.
  useEffect(() => {
    if (stop) {
      holdView();
      revealSelection(true);
    } else if (selection) {
      releaseView();
      if (selection.reveal) revealSelection(false);
    } else returnToView();
  }, [holdView, releaseView, returnToView, revealSelection, selection, stop]);

  return (
    <div
      ref={containerRef}
      className={cn(
        "w-full p-4",
        // The viewer fills the room it is given; its dock sits below the drawing.
        zoomingEnabled && "flex h-full min-h-0 flex-col p-0",
        containerClassName,
      )}
    >
      {renderMessage && (
        <div className="mb-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200">
          {renderMessage}
        </div>
      )}
      <div
        className={
          zoomingEnabled ? "relative flex min-h-0 flex-1 flex-col" : "contents"
        }
      >
        {zoomingEnabled && (
          <MermaidDiagramNavigator
            chartRef={containerRef}
            diagramRef={diagramRef}
            frameRef={frameRef}
            isPanZoomReady={isPanZoomReady}
            section={section}
            sections={sections}
            onFit={() => fitDiagram(true, true)}
            onOpen={paintOverview}
            onPoint={showOverviewPoint}
            onSection={showSection}
          />
        )}
        <div
          ref={interactionLayerRef}
          {...(zoomingEnabled ? INTERACTIVE_VIEWER_PROPS : {})}
          onKeyDown={handleKeyDown}
          className={cn(
            "relative",
            zoomingEnabled
              ? "min-h-0 flex-1 touch-none"
              : "h-full touch-pan-x touch-pan-y touch-pinch-zoom",
            (zoomingEnabled || fitToContainer) && "overflow-hidden",
            zoomingEnabled &&
              "cursor-grab select-none focus-visible:-outline-offset-2 data-[dragging=true]:cursor-grabbing [&_*]:select-none",
          )}
          onClickCapture={handleClickCapture}
          onDragStart={handleDragStart}
          onLostPointerCapture={handleLostPointerCapture}
          onPointerCancel={handlePointerCancel}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
        >
          <div
            ref={diagramRef}
            className={cn(
              "mermaid text-foreground [&_svg]:mx-auto [&_svg]:block [&_svg]:max-w-full [&_svg]:overflow-visible",
              !isPanZoomReady && "invisible",
              zoomingEnabled && "[&_svg]:h-auto [&_svg]:w-auto",
              !zoomingEnabled && "[&_svg]:h-auto",
              diagramClassName,
            )}
          />
        </div>
      </div>
      {zoomingEnabled && (
        <MermaidDiagramToolbar
          formattedZoom={formattedZoom}
          isPanZoomReady={isPanZoomReady}
          onFit={() => fitDiagram(true, true)}
          onFocus={focusDiagram}
          onZoomIn={() => stepZoom(ZOOM_STEP)}
          onZoomOut={() => stepZoom(1 / ZOOM_STEP)}
        />
      )}
    </div>
  );
};

export default MermaidChart;
