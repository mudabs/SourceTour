"use client";

import {
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
} from "react";

import {
  clampViewState,
  getDefaultDiagramScale,
  getDiagramFontSize,
  getDrawnArea,
  getReadableScale,
  getSectionInView,
  getSections,
  getSvgDimensions,
  getTopNodeCenterX,
  getZoomLimits,
  ZOOM_STEP,
  type DiagramArea,
  type DiagramSection,
  type KeptView,
  type KeptViews,
  type Size,
  type ViewState,
} from "~/components/mermaid-diagram-helpers";

import { useDiagramPointerGestures } from "~/hooks/use-diagram-pointer-gestures";
import { useDiagramWheelGestures } from "~/hooks/use-diagram-wheel-gestures";

const ZOOM_LABEL_UPDATE_INTERVAL_MS = 100;
// A diagram opened readable starts just under the title.
const READABLE_TOP_INSET = 16;
const SELECTION_MARGIN = 12;
// Around a section or a selected part, and how large it may get to fill the room.
const AREA_MARGIN = 24;
const AREA_MAX_SCALE = 1.22;
const SELECTED = "[data-selected]";

interface UseMermaidViewportOptions {
  fitPadding: number;
  fitToContainer: boolean;
  onRenderComplete?: () => void;
  renderVersion: number;
  zoomingEnabled: boolean;
  /** Where the reader left each drawing; kept by whoever outlives the viewer. */
  views?: KeptViews;
}

function formatZoom(viewState: ViewState | null) {
  if (!viewState) return "100%";
  return `${Math.round(viewState.scale * 100)}%`;
}

function applyViewState(
  diagramElement: HTMLDivElement | null,
  viewState: ViewState | null,
) {
  if (!diagramElement) return;

  if (!viewState) {
    diagramElement.style.removeProperty("left");
    diagramElement.style.removeProperty("position");
    diagramElement.style.removeProperty("top");
    diagramElement.style.removeProperty("transform");
    diagramElement.style.removeProperty("transform-origin");
    return;
  }

  diagramElement.style.left = "0";
  diagramElement.style.position = "absolute";
  diagramElement.style.top = "0";
  diagramElement.style.transform = `translate3d(${viewState.x}px, ${viewState.y}px, 0) scale(${viewState.scale})`;
  diagramElement.style.transformOrigin = "0 0";
}

function getViewportBounds(element: HTMLDivElement) {
  const rect = element.getBoundingClientRect();
  return {
    left: rect.left + element.clientLeft,
    top: rect.top + element.clientTop,
    width: element.clientWidth || rect.width,
    height: element.clientHeight || rect.height,
  };
}

function getFitScale(
  bounds: { width: number; height: number },
  content: { width: number; height: number },
  padding: number,
) {
  return Math.min(
    Math.max(bounds.width - padding * 2, 1) / content.width,
    Math.max(bounds.height - padding * 2, 1) / content.height,
  );
}

/** The same middle and zoom in other room, as far as that room allows. */
function moveToRoom(
  view: ViewState,
  from: Size,
  to: Size,
  fitPadding: number,
): ViewState {
  const fitScale = getFitScale(to, view, fitPadding);
  const limits = getZoomLimits(fitScale);
  const scale = Math.min(limits.max, Math.max(limits.min, view.scale));
  const centerX = (from.width / 2 - view.x) / view.scale;
  const centerY = (from.height / 2 - view.y) / view.scale;
  return {
    ...view,
    fitScale,
    scale,
    ...clampViewState({
      containerWidth: to.width,
      containerHeight: to.height,
      contentWidth: view.width,
      contentHeight: view.height,
      nextScale: scale,
      nextX: to.width / 2 - centerX * scale,
      nextY: to.height / 2 - centerY * scale,
    }),
  };
}

const percent = (part: number, whole: number) =>
  `${Math.max(0, Math.min(1, part / whole)) * 100}%`;

export function useMermaidViewport({
  fitPadding,
  fitToContainer,
  onRenderComplete,
  renderVersion,
  zoomingEnabled,
  views: sharedViews,
}: UseMermaidViewportOptions) {
  const containerRef = useRef<HTMLDivElement>(null);
  const diagramRef = useRef<HTMLDivElement>(null);
  const interactionLayerRef = useRef<HTMLDivElement>(null);
  const resizeObserverRef = useRef<ResizeObserver | null>(null);
  const viewStateRef = useRef<ViewState | null>(null);
  const animationFrameRef = useRef<number | null>(null);
  const animationTargetRef = useRef<ViewState | null>(null);
  const viewStateFrameRef = useRef<number | null>(null);
  const pendingZoomLabelRef = useRef<ViewState | null>(null);
  const zoomLabelTimeoutRef = useRef<number | null>(null);
  const lastZoomLabelUpdateRef = useRef(0);
  const userInteractedRef = useRef(false);
  // Fit showed the whole drawing: it stays whole when the room changes.
  const wholeRef = useRef(false);
  const roomRef = useRef<Size>({ width: 0, height: 0 });
  const heldViewRef = useRef<(KeptView & { moved: boolean }) | null>(null);
  const [ownViews] = useState<KeptViews>(() => new Map());
  const views = sharedViews ?? ownViews;
  const drawingRef = useRef("");
  /** The frame in the overview that shows what is in view. */
  const frameRef = useRef<HTMLElement>(null);
  const sectionsRef = useRef<DiagramSection[]>([]);
  const [sections, setSections] = useState<DiagramSection[]>([]);
  const [section, setSection] = useState<number | null>(null);
  const completedRenderVersionRef = useRef(0);
  const [formattedZoom, setFormattedZoom] = useState("100%");
  const [isPanZoomReady, setIsPanZoomReady] = useState(false);

  const reportRenderComplete = useEffectEvent(() => {
    onRenderComplete?.();
  });

  const updateZoomLabel = useCallback((nextView: ViewState | null) => {
    lastZoomLabelUpdateRef.current = Date.now();
    setFormattedZoom((currentZoom) => {
      const nextZoom = formatZoom(nextView);
      return currentZoom === nextZoom ? currentZoom : nextZoom;
    });
    setSection(
      nextView
        ? getSectionInView(nextView, roomRef.current, sectionsRef.current)
        : null,
    );
  }, []);

  /** The one place that moves the drawing, and the overview's frame with it. */
  const paint = useCallback((view: ViewState | null) => {
    applyViewState(diagramRef.current, view);
    const frame = frameRef.current;
    if (!frame || !view) return;
    const room = roomRef.current;
    const width = view.width * view.scale;
    const height = view.height * view.scale;
    frame.style.left = percent(-view.x, width);
    frame.style.top = percent(-view.y, height);
    frame.style.right = percent(width + view.x - room.width, width);
    frame.style.bottom = percent(height + view.y - room.height, height);
  }, []);
  const paintOverview = useCallback(() => paint(viewStateRef.current), [paint]);

  const remember = useCallback(
    (view: ViewState) => {
      if (userInteractedRef.current || wholeRef.current)
        views.set(drawingRef.current, {
          view,
          room: roomRef.current,
          whole: wholeRef.current,
        });
      else views.delete(drawingRef.current);
    },
    [views],
  );

  const cancelPendingZoomLabel = useCallback(() => {
    if (zoomLabelTimeoutRef.current !== null) {
      window.clearTimeout(zoomLabelTimeoutRef.current);
      zoomLabelTimeoutRef.current = null;
    }
    pendingZoomLabelRef.current = null;
  }, []);

  const flushPendingZoomLabel = useCallback(() => {
    if (zoomLabelTimeoutRef.current !== null) {
      window.clearTimeout(zoomLabelTimeoutRef.current);
      zoomLabelTimeoutRef.current = null;
    }

    const pendingView = pendingZoomLabelRef.current;
    pendingZoomLabelRef.current = null;
    if (pendingView) {
      updateZoomLabel(pendingView);
    }
  }, [updateZoomLabel]);

  const scheduleZoomLabel = useCallback(
    (nextView: ViewState) => {
      pendingZoomLabelRef.current = nextView;
      if (zoomLabelTimeoutRef.current !== null) return;

      const elapsed = Date.now() - lastZoomLabelUpdateRef.current;
      if (elapsed >= ZOOM_LABEL_UPDATE_INTERVAL_MS) {
        flushPendingZoomLabel();
        return;
      }

      zoomLabelTimeoutRef.current = window.setTimeout(
        flushPendingZoomLabel,
        ZOOM_LABEL_UPDATE_INTERVAL_MS - elapsed,
      );
    },
    [flushPendingZoomLabel],
  );

  const cancelViewStateFrame = useCallback(() => {
    if (viewStateFrameRef.current === null) return;
    cancelAnimationFrame(viewStateFrameRef.current);
    viewStateFrameRef.current = null;
  }, []);

  const cancelViewAnimation = useCallback(() => {
    if (animationFrameRef.current !== null)
      cancelAnimationFrame(animationFrameRef.current);
    animationFrameRef.current = null;
    animationTargetRef.current = null;
  }, []);

  const commitViewState = useCallback(
    (nextView: ViewState | null) => {
      cancelViewAnimation();
      cancelViewStateFrame();
      cancelPendingZoomLabel();
      viewStateRef.current = nextView;
      if (nextView) remember(nextView);
      paint(nextView);
      updateZoomLabel(nextView);
    },
    [
      paint,
      remember,
      cancelPendingZoomLabel,
      cancelViewAnimation,
      cancelViewStateFrame,
      updateZoomLabel,
    ],
  );

  const scheduleViewState = useCallback(
    (nextView: ViewState) => {
      viewStateRef.current = nextView;
      remember(nextView);
      scheduleZoomLabel(nextView);
      if (viewStateFrameRef.current !== null) return;

      viewStateFrameRef.current = requestAnimationFrame(() => {
        viewStateFrameRef.current = null;
        paint(viewStateRef.current);
      });
    },
    [paint, remember, scheduleZoomLabel],
  );

  const animateViewState = useCallback(
    (target: ViewState) => {
      const from = viewStateRef.current;
      if (
        !from ||
        window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
      ) {
        commitViewState(target);
        return;
      }
      cancelViewAnimation();
      cancelViewStateFrame();
      animationTargetRef.current = target;
      remember(target);
      let start: number | null = null;
      const tick = (now: number) => {
        start ??= now;
        const progress = Math.max(0, Math.min((now - start) / 160, 1));
        const eased = 1 - (1 - progress) ** 3;
        const next = {
          ...target,
          x: from.x + (target.x - from.x) * eased,
          y: from.y + (target.y - from.y) * eased,
          scale: from.scale + (target.scale - from.scale) * eased,
        };
        viewStateRef.current = next;
        paint(next);
        scheduleZoomLabel(next);
        if (progress < 1)
          animationFrameRef.current = requestAnimationFrame(tick);
        else commitViewState(target);
      };
      animationFrameRef.current = requestAnimationFrame(tick);
    },
    [
      cancelViewAnimation,
      cancelViewStateFrame,
      commitViewState,
      paint,
      remember,
      scheduleZoomLabel,
    ],
  );

  const disconnectResizeObserver = useCallback(() => {
    resizeObserverRef.current?.disconnect();
    resizeObserverRef.current = null;
  }, []);

  /**
   * `whole` (the Fit button) shows the entire diagram. Otherwise the viewer
   * opens readable: a diagram whose text would be too small when fitted
   * whole opens at a readable size instead, on the topmost node (where the
   * flow starts), to pan around from there.
   */
  const fitDiagram = useCallback(
    (animate = false, whole = false) => {
      const containerElement = interactionLayerRef.current;
      const svgElement = diagramRef.current?.querySelector("svg");
      if (!(containerElement instanceof HTMLDivElement)) return;
      if (!(svgElement instanceof SVGSVGElement)) return;

      const bounds = getViewportBounds(containerElement);
      const { height, width } = getSvgDimensions(svgElement);
      if (bounds.width <= 0 || bounds.height <= 0) return;
      const fitScale = getFitScale(bounds, { width, height }, fitPadding);
      const scale =
        zoomingEnabled && !whole
          ? getReadableScale(fitScale, getDiagramFontSize(svgElement))
          : fitScale;
      const position =
        scale === fitScale
          ? {
              x: (bounds.width - width * scale) / 2,
              y: (bounds.height - height * scale) / 2,
            }
          : clampViewState({
              containerHeight: bounds.height,
              containerWidth: bounds.width,
              contentHeight: height,
              contentWidth: width,
              nextScale: scale,
              nextX:
                bounds.width / 2 -
                (getTopNodeCenterX(svgElement, width) ?? width / 2) * scale,
              nextY: READABLE_TOP_INSET,
            });

      userInteractedRef.current = false;
      wholeRef.current = whole;
      (animate ? animateViewState : commitViewState)({
        fitScale,
        height,
        scale,
        width,
        ...position,
      });
    },
    [animateViewState, commitViewState, fitPadding, zoomingEnabled],
  );

  /** Shows the point of the drawing in the middle, at `scale` if it can. */
  const showPoint = useCallback(
    (x: number, y: number, scale: number, section?: number) => {
      const current = viewStateRef.current;
      const room = roomRef.current;
      if (!current || room.width <= 0) return;
      const { min, max } = getZoomLimits(current.fitScale);
      const nextScale = Math.min(max, Math.max(min, scale));
      userInteractedRef.current = true;
      wholeRef.current = false;
      animateViewState({
        ...current,
        section,
        scale: nextScale,
        ...clampViewState({
          containerWidth: room.width,
          containerHeight: room.height,
          contentWidth: current.width,
          contentHeight: current.height,
          nextScale,
          nextX: room.width / 2 - x * nextScale,
          nextY: room.height / 2 - y * nextScale,
        }),
      });
    },
    [animateViewState],
  );

  const showArea = useCallback(
    (area: DiagramArea, section?: number) => {
      const fitScale = viewStateRef.current?.fitScale ?? 0;
      showPoint(
        area.x + area.width / 2,
        area.y + area.height / 2,
        Math.min(
          getFitScale(roomRef.current, area, AREA_MARGIN),
          Math.max(AREA_MAX_SCALE, fitScale),
        ),
        section,
      );
    },
    [showPoint],
  );

  const showSection = useCallback(
    (index: number) => {
      const area = sectionsRef.current[index];
      if (area) showArea(area, index);
    },
    [showArea],
  );

  /** The overview was clicked at this share of its width and height. */
  const showOverviewPoint = useCallback(
    (left: number, top: number) => {
      const view = viewStateRef.current;
      const svgElement = diagramRef.current?.querySelector("svg");
      if (!view || !svgElement) return;
      showPoint(
        left * view.width,
        top * view.height,
        Math.max(
          view.scale,
          getReadableScale(view.fitScale, getDiagramFontSize(svgElement)),
        ),
      );
    },
    [showPoint],
  );

  /** The selected part, or else the section in view, or else a readable start. */
  const focusDiagram = useCallback(() => {
    const view = viewStateRef.current;
    const svgElement = diagramRef.current?.querySelector("svg");
    if (!view || !svgElement) return;
    const selected = getDrawnArea(
      svgElement,
      svgElement.querySelectorAll(SELECTED),
      view,
    );
    if (selected) showArea(selected);
    else if (sectionsRef.current.length > 0)
      showSection(
        getSectionInView(view, roomRef.current, sectionsRef.current) ?? 0,
      );
    else fitDiagram(true);
  }, [fitDiagram, showArea, showSection]);

  /**
   * Moves to what was just selected, in the room its details leave. `whole`:
   * several parts, which are all shown even where that takes zooming out.
   */
  const revealSelection = useCallback(
    (whole: boolean) => {
      const layer = interactionLayerRef.current;
      const svgElement = diagramRef.current?.querySelector("svg");
      if (!viewStateRef.current || !layer || !svgElement) return;
      const area = getDrawnArea(
        svgElement,
        svgElement.querySelectorAll(SELECTED),
        viewStateRef.current,
      );
      const room = getViewportBounds(layer);
      if (!area || room.width <= 0 || room.height <= 0) return;
      const view = moveToRoom(
        viewStateRef.current,
        roomRef.current,
        room,
        fitPadding,
      );
      viewStateRef.current = view;
      roomRef.current = room;
      // No closer than it takes to read, so what is around it stays in view.
      showPoint(
        area.x + area.width / 2,
        area.y + area.height / 2,
        Math.min(
          whole ? getFitScale(room, area, AREA_MARGIN) : Infinity,
          Math.max(
            view.scale,
            getReadableScale(view.fitScale, getDiagramFontSize(svgElement)),
          ),
        ),
      );
    },
    [fitPadding, showPoint],
  );

  /** Holds on to where the reader is, for `returnToView`. */
  const holdView = useCallback(() => {
    if (!viewStateRef.current) return;
    heldViewRef.current ??= {
      view: animationTargetRef.current ?? viewStateRef.current,
      room: roomRef.current,
      whole: wholeRef.current,
      moved: userInteractedRef.current,
    };
  }, []);
  const releaseView = useCallback(() => {
    heldViewRef.current = null;
  }, []);
  /** Back to the view held, if any, also while another type hides the drawing. */
  const returnToView = useCallback(() => {
    const held = heldViewRef.current;
    const layer = interactionLayerRef.current;
    heldViewRef.current = null;
    if (!held || !layer) return;
    const room = getViewportBounds(layer);
    const shown = room.width > 0 && room.height > 0;
    roomRef.current = shown ? room : held.room;
    if (shown && !held.moved) {
      fitDiagram(true, held.whole);
      return;
    }
    userInteractedRef.current = held.moved;
    wholeRef.current = held.whole;
    if (shown)
      animateViewState(moveToRoom(held.view, held.room, room, fitPadding));
    else commitViewState(held.view);
  }, [animateViewState, commitViewState, fitDiagram, fitPadding]);

  const scaleDiagramForReading = useCallback(() => {
    const containerElement = interactionLayerRef.current;
    const svgElement = diagramRef.current?.querySelector("svg");
    if (!(containerElement instanceof HTMLDivElement)) return;
    if (!(svgElement instanceof SVGSVGElement)) return;

    const { height, width } = getSvgDimensions(svgElement);
    const scale = getDefaultDiagramScale({
      containerWidth: getViewportBounds(containerElement).width,
      contentWidth: width,
    });

    svgElement.style.width = `${width * scale}px`;
    svgElement.style.height = `${height * scale}px`;
  }, []);

  const zoomAroundPoint = useCallback(
    (
      scaleFactor: number,
      clientX: number,
      clientY: number,
      animate = false,
    ) => {
      const currentView =
        (animate ? animationTargetRef.current : null) ?? viewStateRef.current;
      const containerElement = interactionLayerRef.current;
      if (!currentView || !(containerElement instanceof HTMLDivElement)) return;

      const bounds = getViewportBounds(containerElement);
      const localX = clientX - bounds.left;
      const localY = clientY - bounds.top;
      const { min: minScale, max: maxScale } = getZoomLimits(
        currentView.fitScale,
      );
      const nextScale = Math.min(
        maxScale,
        Math.max(minScale, currentView.scale * scaleFactor),
      );
      const contentX = (localX - currentView.x) / currentView.scale;
      const contentY = (localY - currentView.y) / currentView.scale;
      const clamped = clampViewState({
        containerHeight: bounds.height,
        containerWidth: bounds.width,
        contentHeight: currentView.height,
        contentWidth: currentView.width,
        nextScale,
        nextX: localX - contentX * nextScale,
        nextY: localY - contentY * nextScale,
      });
      const nextView = {
        ...currentView,
        section: undefined,
        scale: nextScale,
        x: clamped.x,
        y: clamped.y,
      };

      userInteractedRef.current = true;
      wholeRef.current = false;
      if (animate) {
        animateViewState(nextView);
      } else {
        scheduleViewState(nextView);
      }
    },
    [animateViewState, scheduleViewState],
  );

  const panBy = useCallback(
    (deltaX: number, deltaY: number) => {
      const currentView = viewStateRef.current;
      const containerElement = interactionLayerRef.current;
      if (!currentView || !(containerElement instanceof HTMLDivElement)) return;

      const bounds = getViewportBounds(containerElement);
      const clamped = clampViewState({
        containerHeight: bounds.height,
        containerWidth: bounds.width,
        contentHeight: currentView.height,
        contentWidth: currentView.width,
        nextScale: currentView.scale,
        nextX: currentView.x + deltaX,
        nextY: currentView.y + deltaY,
      });

      userInteractedRef.current = true;
      wholeRef.current = false;
      scheduleViewState({
        ...currentView,
        section: undefined,
        x: clamped.x,
        y: clamped.y,
      });
    },
    [scheduleViewState],
  );

  const pinchTo = useCallback(
    (
      baseView: ViewState,
      startClientX: number,
      startClientY: number,
      clientX: number,
      clientY: number,
      scaleFactor: number,
    ) => {
      const containerElement = interactionLayerRef.current;
      if (!(containerElement instanceof HTMLDivElement)) return null;

      const bounds = getViewportBounds(containerElement);
      const localStartX = startClientX - bounds.left;
      const localStartY = startClientY - bounds.top;
      const localX = clientX - bounds.left;
      const localY = clientY - bounds.top;
      const { min: minScale, max: maxScale } = getZoomLimits(baseView.fitScale);
      const nextScale = Math.min(
        maxScale,
        Math.max(minScale, baseView.scale * scaleFactor),
      );
      const contentX = (localStartX - baseView.x) / baseView.scale;
      const contentY = (localStartY - baseView.y) / baseView.scale;
      const clamped = clampViewState({
        containerHeight: bounds.height,
        containerWidth: bounds.width,
        contentHeight: baseView.height,
        contentWidth: baseView.width,
        nextScale,
        nextX: localX - contentX * nextScale,
        nextY: localY - contentY * nextScale,
      });
      const nextView = {
        ...baseView,
        section: undefined,
        scale: nextScale,
        x: clamped.x,
        y: clamped.y,
      };

      userInteractedRef.current = true;
      wholeRef.current = false;
      scheduleViewState(nextView);
      return nextView;
    },
    [scheduleViewState],
  );

  const stepZoom = useCallback(
    (scaleFactor: number) => {
      const containerElement = interactionLayerRef.current;
      if (!(containerElement instanceof HTMLDivElement)) return;

      const bounds = getViewportBounds(containerElement);
      zoomAroundPoint(
        scaleFactor,
        bounds.left + bounds.width / 2,
        bounds.top + bounds.height / 2,
        true,
      );
    },
    [zoomAroundPoint],
  );

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      if (
        !zoomingEnabled ||
        !isPanZoomReady ||
        // The viewer's own keys, also from a selectable element inside it.
        (event.target !== event.currentTarget &&
          !(event.target as Element).closest("[data-selectable-id]")) ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey
      )
        return;
      switch (event.key) {
        case "+":
        case "=":
          stepZoom(ZOOM_STEP);
          break;
        case "-":
          stepZoom(1 / ZOOM_STEP);
          break;
        case "0":
        case "Home":
          fitDiagram(true, true);
          break;
        case "ArrowLeft":
          cancelViewAnimation();
          panBy(40, 0);
          break;
        case "ArrowRight":
          cancelViewAnimation();
          panBy(-40, 0);
          break;
        case "ArrowUp":
          cancelViewAnimation();
          panBy(0, 40);
          break;
        case "ArrowDown":
          cancelViewAnimation();
          panBy(0, -40);
          break;
        default:
          return;
      }
      event.preventDefault();
    },
    [
      cancelViewAnimation,
      fitDiagram,
      isPanZoomReady,
      panBy,
      stepZoom,
      zoomingEnabled,
    ],
  );

  const handleDragStart = useCallback(
    (event: DragEvent<HTMLDivElement>) => {
      if (zoomingEnabled) {
        event.preventDefault();
      }
    },
    [zoomingEnabled],
  );

  const {
    handleClickCapture,
    handleLostPointerCapture,
    handlePointerDown,
    handlePointerMove,
    handlePointerUp,
    resetInteractionState,
    hasActivePointers,
  } = useDiagramPointerGestures({
    enabled: zoomingEnabled && isPanZoomReady,
    layerRef: interactionLayerRef,
    viewRef: viewStateRef,
    onStart: cancelViewAnimation,
    onEnd: flushPendingZoomLabel,
    panBy,
    pinchTo,
  });

  useDiagramWheelGestures({
    enabled: zoomingEnabled && isPanZoomReady,
    layerRef: interactionLayerRef,
    onStart: cancelViewAnimation,
    hasActivePointers,
    panBy,
    zoomAroundPoint,
  });

  const resetViewportInteraction = useEffectEvent(() => {
    resetInteractionState();
    cancelViewAnimation();
    flushPendingZoomLabel();
  });

  useEffect(() => {
    const reset = () => resetViewportInteraction();
    window.addEventListener("blur", reset);
    return () => {
      window.removeEventListener("blur", reset);
      reset();
    };
  }, []);

  /** `drawing`: the Mermaid source about to be drawn. */
  const prepareForRender = useCallback(
    (drawing: string) => {
      drawingRef.current = drawing;
      setIsPanZoomReady(false);
      disconnectResizeObserver();
      resetInteractionState();
      commitViewState(null);
    },
    [commitViewState, disconnectResizeObserver, resetInteractionState],
  );

  useEffect(() => {
    if (renderVersion === 0) return;

    const containerElement = interactionLayerRef.current;
    const svgElement = diagramRef.current?.querySelector("svg");
    if (!(containerElement instanceof HTMLDivElement)) return;
    if (!(svgElement instanceof SVGSVGElement)) return;

    disconnectResizeObserver();
    resetInteractionState();
    userInteractedRef.current = false;
    wholeRef.current = false;
    commitViewState(null);

    svgElement.style.maxWidth = "none";
    const { height, width } = getSvgDimensions(svgElement);
    svgElement.style.width = `${width}px`;
    svgElement.style.height = `${height}px`;

    // Nothing can be measured while another type hides the stage.
    const readSections = () => {
      sectionsRef.current = getSections(svgElement, { width, height });
      setSections(sectionsRef.current);
    };
    const hasRoom = ({ width, height }: Size) => width > 0 && height > 0;
    const opened = getViewportBounds(containerElement);
    if (zoomingEnabled) readSections();
    // The same drawing again, in other colors or after another type.
    const saved = zoomingEnabled ? views.get(drawingRef.current) : undefined;
    const kept =
      saved?.view.width === width && saved.view.height === height
        ? saved
        : undefined;
    roomRef.current = hasRoom(opened) ? opened : (kept?.room ?? opened);
    if (kept && !kept.whole) {
      userInteractedRef.current = true;
      commitViewState(
        moveToRoom(kept.view, kept.room, roomRef.current, fitPadding),
      );
    } else if (zoomingEnabled || fitToContainer) {
      wholeRef.current = Boolean(kept);
      fitDiagram(false, wholeRef.current);
    } else {
      scaleDiagramForReading();
    }

    let measured = hasRoom(opened);
    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(() => {
        const bounds = getViewportBounds(containerElement);
        if (!hasRoom(bounds)) return;
        if (zoomingEnabled && !measured) readSections();
        const firstRoom = !measured;
        measured = true;
        const previous = roomRef.current;
        if (
          !firstRoom &&
          bounds.width === previous.width &&
          bounds.height === previous.height
        )
          return;
        roomRef.current = bounds;
        // A panel opening for a selected part must not push that part away.
        const keepSelectionVisible = () => {
          const target = diagramRef.current
            ?.querySelector(SELECTED)
            ?.getBoundingClientRect();
          if (!target) return;
          const view = getViewportBounds(containerElement);
          const shift = (
            start: number,
            size: number,
            from: number,
            room: number,
          ) =>
            Math.min(0, from + room - SELECTION_MARGIN - start - size) ||
            Math.max(0, from + SELECTION_MARGIN - start);
          const x = shift(target.left, target.width, view.left, view.width);
          const y = shift(target.top, target.height, view.top, view.height);
          if (x || y) panBy(x, y);
        };
        const current = viewStateRef.current;
        if (zoomingEnabled && userInteractedRef.current && current) {
          resetInteractionState();
          commitViewState(moveToRoom(current, previous, bounds, fitPadding));
          keepSelectionVisible();
          return;
        }
        if (zoomingEnabled || fitToContainer) {
          fitDiagram(false, wholeRef.current);
          if (zoomingEnabled) keepSelectionVisible();
        } else {
          scaleDiagramForReading();
        }
      });
      resizeObserverRef.current = resizeObserver;
      resizeObserver.observe(containerElement);
    }

    setIsPanZoomReady(true);
    if (completedRenderVersionRef.current !== renderVersion) {
      completedRenderVersionRef.current = renderVersion;
      reportRenderComplete();
    }

    return () => {
      resizeObserver?.disconnect();
      if (resizeObserverRef.current === resizeObserver) {
        resizeObserverRef.current = null;
      }
    };
  }, [
    commitViewState,
    disconnectResizeObserver,
    fitDiagram,
    fitPadding,
    fitToContainer,
    panBy,
    renderVersion,
    resetInteractionState,
    scaleDiagramForReading,
    views,
    zoomingEnabled,
  ]);

  useEffect(
    () => () => {
      cancelViewAnimation();
      cancelViewStateFrame();
      cancelPendingZoomLabel();
      disconnectResizeObserver();
    },
    [
      cancelPendingZoomLabel,
      cancelViewAnimation,
      cancelViewStateFrame,
      disconnectResizeObserver,
    ],
  );

  return {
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
    handleDragStart,
    handleKeyDown,
    handleClickCapture,
    handlePointerCancel: handlePointerUp,
    handleLostPointerCapture,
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
  };
}
