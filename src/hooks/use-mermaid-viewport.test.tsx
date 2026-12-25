import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PointerEvent as ReactPointerEvent } from "react";

import type { KeptViews } from "~/components/mermaid-diagram-helpers";
import { useMermaidViewport } from "~/hooks/use-mermaid-viewport";

const CONTAINER_BOUNDS = {
  bottom: 600,
  height: 600,
  left: 0,
  right: 1000,
  top: 0,
  width: 1000,
  x: 0,
  y: 0,
  toJSON: () => ({}),
} as DOMRect;

function createTouchPointerEvent({
  clientX,
  clientY,
  pointerId,
}: {
  clientX: number;
  clientY: number;
  pointerId: number;
}) {
  const target = document.createElement("div");
  const currentTarget = document.createElement("div");
  currentTarget.setPointerCapture = vi.fn();
  currentTarget.hasPointerCapture = vi.fn().mockReturnValue(false);
  currentTarget.releasePointerCapture = vi.fn();

  return {
    button: 0,
    clientX,
    clientY,
    currentTarget,
    pointerId,
    pointerType: "touch",
    preventDefault: vi.fn(),
    target,
  } as unknown as ReactPointerEvent<HTMLDivElement>;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function setupInteractiveViewport(bounds = CONTAINER_BOUNDS) {
  const { rerender, result } = renderHook(
    ({ renderVersion }: { renderVersion: number }) =>
      useMermaidViewport({
        fitPadding: 24,
        fitToContainer: false,
        renderVersion,
        zoomingEnabled: true,
      }),
    { initialProps: { renderVersion: 0 } },
  );

  const containerElement = document.createElement("div");
  containerElement.getBoundingClientRect = () => CONTAINER_BOUNDS;
  const diagramElement = document.createElement("div");
  diagramElement.innerHTML =
    "<svg viewBox='0 0 100 100'><rect width='100' height='100' /></svg>";

  result.current.containerRef.current = containerElement;
  result.current.diagramRef.current = diagramElement;
  const layer = document.createElement("div");
  layer.getBoundingClientRect = () => bounds;
  result.current.interactionLayerRef.current = layer;

  act(() => {
    rerender({ renderVersion: 1 });
  });
  expect(result.current.isPanZoomReady).toBe(true);

  return { result, layer, diagramElement };
}

describe("useMermaidViewport", () => {
  it("keeps panning with the remaining finger after a pinch ends", () => {
    const { result } = setupInteractiveViewport();

    act(() => {
      result.current.handlePointerDown(
        createTouchPointerEvent({ clientX: 100, clientY: 100, pointerId: 1 }),
      );
      result.current.handlePointerDown(
        createTouchPointerEvent({ clientX: 200, clientY: 200, pointerId: 2 }),
      );
      result.current.handlePointerUp(
        createTouchPointerEvent({ clientX: 200, clientY: 200, pointerId: 2 }),
      );
    });

    const moveEvent = createTouchPointerEvent({
      clientX: 130,
      clientY: 120,
      pointerId: 1,
    });
    act(() => {
      result.current.handlePointerMove(moveEvent);
    });

    expect(moveEvent.preventDefault).toHaveBeenCalled();
  });

  it("stops panning once the last finger lifts after a pinch", () => {
    const { result } = setupInteractiveViewport();

    act(() => {
      result.current.handlePointerDown(
        createTouchPointerEvent({ clientX: 100, clientY: 100, pointerId: 1 }),
      );
      result.current.handlePointerDown(
        createTouchPointerEvent({ clientX: 200, clientY: 200, pointerId: 2 }),
      );
      result.current.handlePointerUp(
        createTouchPointerEvent({ clientX: 200, clientY: 200, pointerId: 2 }),
      );
      result.current.handlePointerUp(
        createTouchPointerEvent({ clientX: 100, clientY: 100, pointerId: 1 }),
      );
    });

    const moveEvent = createTouchPointerEvent({
      clientX: 130,
      clientY: 120,
      pointerId: 1,
    });
    act(() => {
      result.current.handlePointerMove(moveEvent);
    });

    expect(moveEvent.preventDefault).not.toHaveBeenCalled();
  });
  it("uses the reading width for tall maps instead of squeezing labels into the viewport height", () => {
    const { rerender, result } = renderHook(
      ({ renderVersion }) =>
        useMermaidViewport({
          fitPadding: 0,
          fitToContainer: false,
          renderVersion,
          zoomingEnabled: false,
        }),
      { initialProps: { renderVersion: 0 } },
    );
    const container = document.createElement("div");
    container.getBoundingClientRect = () => CONTAINER_BOUNDS;
    const diagram = document.createElement("div");
    diagram.innerHTML =
      "<svg viewBox='0 0 1600 2240'><rect width='1600' height='2240' /></svg>";
    result.current.containerRef.current = container;
    result.current.interactionLayerRef.current = container;
    result.current.diagramRef.current = diagram;
    act(() => {
      rerender({ renderVersion: 1 });
    });
    const svg = diagram.querySelector("svg")!;
    expect(svg.style.width).toBe("1000px");
    expect(svg.style.height).toBe("1400px");
    expect(diagram.style.transform).toBe("");
  });
});

function readView(element: HTMLDivElement) {
  const match = /translate3d\((.*?)px, (.*?)px, 0(?:px)?\) scale\((.*?)\)/.exec(
    element.style.transform,
  )!;
  return { x: Number(match[1]), y: Number(match[2]), scale: Number(match[3]) };
}

function controlFrames() {
  let id = 0;
  const frames = new Map<number, FrameRequestCallback>();
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frames.set(++id, callback);
    return id;
  });
  vi.stubGlobal("cancelAnimationFrame", (key: number) => frames.delete(key));
  return (time: number) =>
    act(() => {
      const pending = [...frames.values()];
      frames.clear();
      pending.forEach((callback) => callback(time));
    });
}

describe("viewport geometry and motion", () => {
  it("fits the actual inner canvas, excluding outer padding", () => {
    const { diagramElement } = setupInteractiveViewport({
      ...CONTAINER_BOUNDS,
      left: 20,
      top: 20,
      width: 800,
      height: 500,
    });
    const view = readView(diagramElement);
    expect(view.x).toBeCloseTo(174);
    expect(view.y).toBeCloseTo(24);
    expect(view.scale).toBeCloseTo(4.52);
  });
  it("interrupts a button animation at its displayed position when grabbed", () => {
    const frame = controlFrames();
    const { result, diagramElement } = setupInteractiveViewport();
    act(() => result.current.stepZoom(3));
    frame(0);
    frame(80);
    const midway = readView(diagramElement);
    expect(midway.scale).toBeGreaterThan(5.52);
    expect(midway.scale).toBeLessThan(5.52 * 3);
    act(() =>
      result.current.handlePointerDown(
        createTouchPointerEvent({ pointerId: 1, clientX: 300, clientY: 200 }),
      ),
    );
    frame(200);
    expect(readView(diagramElement)).toEqual(midway);
    act(() =>
      result.current.handlePointerMove(
        createTouchPointerEvent({ pointerId: 1, clientX: 320, clientY: 230 }),
      ),
    );
    frame(220);
    const after = readView(diagramElement);
    expect(after.scale).toBe(midway.scale);
    expect(after.x - midway.x).toBeCloseTo(20);
    expect(after.y - midway.y).toBeCloseTo(30);
  });
  it("applies toolbar changes immediately with reduced motion", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    const { result, diagramElement } = setupInteractiveViewport();
    act(() => result.current.stepZoom(1.18));
    expect(readView(diagramElement).scale).toBeCloseTo(5.52 * 1.18);
    expect(result.current.formattedZoom).toBe("651%");
  });
  it("preserves the content at the center while resizing a zoomed canvas", () => {
    let resize = () => {};
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          resize = callback;
        }
        observe() {}
        disconnect() {}
      },
    );
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    const { result, layer, diagramElement } = setupInteractiveViewport();
    act(() => result.current.stepZoom(3));
    const before = readView(diagramElement);
    layer.getBoundingClientRect = () => ({
      ...CONTAINER_BOUNDS,
      width: 600,
      height: 400,
    });
    act(() => resize());
    const after = readView(diagramElement);
    expect(after.scale).toBe(before.scale);
    expect((300 - after.x) / after.scale).toBeCloseTo(
      (500 - before.x) / before.scale,
    );
    expect((200 - after.y) / after.scale).toBeCloseTo(
      (300 - before.y) / before.scale,
    );
  });
  it("keeps the selected part in view when a panel takes some of the room", () => {
    let resize = () => {};
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          resize = callback;
        }
        observe() {}
        disconnect() {}
      },
    );
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    vi.stubGlobal("requestAnimationFrame", (draw: () => void) => {
      draw();
      return 1;
    });
    const { result, layer, diagramElement } = setupInteractiveViewport();
    act(() => result.current.stepZoom(3));
    // A part near the bottom of the drawing, 10 by 10 at (50, 70).
    const part = diagramElement.querySelector("rect")!;
    part.setAttribute("data-selected", "");
    const place = () => {
      const view = readView(diagramElement);
      return new DOMRect(
        view.x + 50 * view.scale,
        view.y + 70 * view.scale,
        10 * view.scale,
        10 * view.scale,
      );
    };
    part.getBoundingClientRect = place;
    layer.getBoundingClientRect = () => ({ ...CONTAINER_BOUNDS, height: 300 });
    expect(place().bottom).toBeGreaterThan(300);
    act(() => resize());
    expect(place().top).toBeGreaterThanOrEqual(0);
    expect(place().bottom).toBeLessThanOrEqual(300);
  });
});

/** A 1000 by 4000 drawing with two sections, or with the clusters given. */
const SECTIONS = `
  <g class="cluster"><rect data-area="100 200 300 400" /><g class="cluster-label">Web  app</g></g>
  <g class="cluster"><rect data-area="500 3000 400 300" /><g class="cluster-label"><text><tspan class="text-outer-tspan">Storage</tspan><tspan class="text-outer-tspan">[Data]</tspan></text></g></g>`;

function setupDrawing({
  views,
  drawing = "flowchart TD",
  clusters = SECTIONS,
  bounds = CONTAINER_BOUNDS,
}: {
  views?: KeptViews;
  drawing?: string;
  clusters?: string;
  bounds?: DOMRect;
} = {}) {
  let resize = () => {};
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        resize = callback;
      }
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  vi.stubGlobal("requestAnimationFrame", (draw: () => void) => {
    draw();
    return 1;
  });
  const { rerender, result, unmount } = renderHook(
    ({ renderVersion }: { renderVersion: number }) =>
      useMermaidViewport({
        fitPadding: 24,
        fitToContainer: false,
        renderVersion,
        views,
        zoomingEnabled: true,
      }),
    { initialProps: { renderVersion: 0 } },
  );
  const layer = document.createElement("div");
  let room = bounds;
  layer.getBoundingClientRect = () => room;
  const diagram = document.createElement("div");
  diagram.innerHTML = `<svg viewBox="0 0 1000 4000">${clusters}</svg>`;
  // Elements are where the transform puts them, as in a browser.
  const place = (x: number, y: number, width: number, height: number) => {
    const view = diagram.style.transform
      ? readView(diagram)
      : { x: 0, y: 0, scale: 1 };
    return room.width === 0
      ? new DOMRect()
      : new DOMRect(
          view.x + x * view.scale,
          view.y + y * view.scale,
          width * view.scale,
          height * view.scale,
        );
  };
  diagram.querySelector("svg")!.getBoundingClientRect = () =>
    place(0, 0, 1000, 4000);
  for (const part of diagram.querySelectorAll<SVGElement>("[data-area]")) {
    const area = part.dataset.area!.split(" ").map(Number) as [
      number,
      number,
      number,
      number,
    ];
    part.getBoundingClientRect = () => place(...area);
  }
  result.current.containerRef.current = layer;
  result.current.interactionLayerRef.current = layer;
  result.current.diagramRef.current = diagram;
  act(() => result.current.prepareForRender(drawing));
  act(() => rerender({ renderVersion: 1 }));
  /** The point of the drawing in the middle of the room, and the zoom. */
  const middle = () => {
    const view = readView(diagram);
    return [
      Math.round((room.width / 2 - view.x) / view.scale),
      Math.round((room.height / 2 - view.y) / view.scale),
      Number(view.scale.toFixed(3)),
    ];
  };
  return {
    result,
    diagram,
    middle,
    unmount,
    room: () => room,
    /** Before the browser reports it. */
    changeRoom: (height: number) => {
      room = { ...room, height };
    },
    reportRoom: () => act(() => resize()),
    resizeTo: (width: number, height: number) => {
      room = { ...CONTAINER_BOUNDS, width, height };
      act(() => resize());
    },
  };
}

describe("sections and the overview", () => {
  it("moves to a section, follows a drag to another, and shows all with Fit", () => {
    const { result, middle } = setupDrawing();
    expect(result.current.sections.map(({ label }) => label)).toEqual([
      "Web app",
      "Storage [Data]",
    ]);
    act(() => result.current.showSection(1));
    expect(middle()).toEqual([689, 3150, 1.22]);
    expect(result.current.section).toBe(1);
    expect(result.current.formattedZoom).toBe("122%");

    vi.useFakeTimers();
    try {
      const drag = (type: "Down" | "Move" | "Up", clientY: number) =>
        act(() =>
          result.current[`handlePointer${type}`](
            createTouchPointerEvent({ pointerId: 1, clientX: 500, clientY }),
          ),
        );
      drag("Down", 0);
      drag("Move", 3200);
      drag("Up", 3200);
      act(() => vi.runAllTimers());
    } finally {
      vi.useRealTimers();
    }
    expect(result.current.section).toBe(0);

    act(() => result.current.fitDiagram(true, true));
    expect(middle()).toEqual([500, 2000, 0.138]);
    expect(result.current.section).toBeNull();
  });

  it("leaves out unnamed groups and a group around the others", () => {
    const { result } = setupDrawing({
      clusters: `<g class="cluster"><rect data-area="0 0 1000 4000" /><g class="cluster-label">System</g></g>
        <g class="cluster"><rect data-area="0 0 50 50" /><g class="cluster-label"> </g></g>${SECTIONS}`,
    });
    expect(result.current.sections.map(({ label }) => label)).toEqual([
      "Web app",
      "Storage [Data]",
    ]);
  });

  it("focuses the selected part, else the section in view, else the start", () => {
    const { result, diagram, middle } = setupDrawing();
    act(() => result.current.fitDiagram(false, true));
    act(() => result.current.focusDiagram());
    expect(middle()).toEqual([311, 400, 1.22]);

    diagram
      .querySelectorAll("[data-area]")[1]!
      .setAttribute("data-selected", "");
    act(() => result.current.focusDiagram());
    expect(middle()).toEqual([689, 3150, 1.22]);

    const plain = setupDrawing({ clusters: "" });
    const start = plain.middle();
    act(() => plain.result.current.stepZoom(2));
    expect(plain.middle()).not.toEqual(start);
    act(() => plain.result.current.focusDiagram());
    expect(plain.middle()).toEqual(start);
    expect(plain.result.current.section).toBeNull();
  });

  it("brings a part chosen elsewhere into the room its details leave", () => {
    const { result, diagram, changeRoom, reportRoom, middle } = setupDrawing();
    const before = middle();
    act(() => result.current.revealSelection(false));
    expect(middle()).toEqual(before);

    diagram
      .querySelectorAll("[data-area]")[1]!
      .setAttribute("data-selected", "");
    changeRoom(300);
    act(() => result.current.revealSelection(false));
    const shown = middle();
    expect(shown[1]).toBe(3150);
    reportRoom();
    expect(middle()).toEqual(shown);
  });

  it("shows every part of a tour's step, then returns to where the reader was", () => {
    const { result, diagram, middle, room } = setupDrawing();
    act(() => result.current.showSection(0));
    const before = middle();
    act(() => result.current.holdView());
    // Both sections: more than fits at the reader's zoom.
    diagram
      .querySelectorAll("[data-area]")
      .forEach((part) => part.setAttribute("data-selected", ""));
    act(() => result.current.revealSelection(true));
    expect(middle()[2]).toBeLessThan(before[2]!);
    for (const part of diagram.querySelectorAll("[data-area]")) {
      const { top, bottom } = part.getBoundingClientRect();
      expect(top).toBeGreaterThanOrEqual(0);
      expect(bottom).toBeLessThanOrEqual(room().height);
    }
    // One part again: back to a size that can be read.
    const [first] = diagram.querySelectorAll("[data-area]");
    first!.removeAttribute("data-selected");
    act(() => result.current.revealSelection(true));
    expect(middle()[2]).toBeGreaterThanOrEqual(0.75);
    first!.setAttribute("data-selected", "");
    // A later step keeps the first view.
    act(() => result.current.holdView());
    act(() => result.current.returnToView());
    expect(middle()).toEqual(before);
    // Nothing is held any more.
    act(() => result.current.stepZoom(2));
    const moved = middle();
    act(() => result.current.returnToView());
    expect(middle()).toEqual(moved);
  });

  it("returns to an untouched or whole drawing as it opened, and stays when let go", () => {
    for (const whole of [false, true]) {
      const { result, middle, resizeTo, unmount } = setupDrawing();
      if (whole) act(() => result.current.fitDiagram(false, true));
      const before = middle();
      act(() => result.current.holdView());
      act(() => result.current.showSection(1));
      act(() => result.current.returnToView());
      expect(middle()).toEqual(before);
      // Still not the reader's own: other room fits it again.
      resizeTo(1000, 300);
      const fitted = middle();
      act(() => result.current.fitDiagram(false, whole));
      expect(middle()).toEqual(fitted);
      unmount();
    }
    const { result, middle } = setupDrawing();
    act(() => result.current.holdView());
    act(() => result.current.showSection(1));
    const section = middle();
    act(() => result.current.releaseView());
    act(() => result.current.returnToView());
    expect(middle()).toEqual(section);
  });

  it("returns to the view while another type hides the drawing", () => {
    const { result, middle, changeRoom, reportRoom } = setupDrawing();
    act(() => result.current.showSection(0));
    const before = middle();
    act(() => result.current.holdView());
    act(() => result.current.showSection(1));
    changeRoom(0);
    act(() => result.current.returnToView());
    changeRoom(600);
    reportRoom();
    expect(middle()).toEqual(before);
  });

  it("frames what is in view, and goes where the overview is clicked", () => {
    const { result, middle } = setupDrawing();
    const frame = document.createElement("i");
    result.current.frameRef.current = frame;
    act(() => result.current.fitDiagram(false, true));
    const inset = () =>
      (["left", "top", "right", "bottom"] as const).map((side) =>
        Number.parseFloat(frame.style[side]),
      );
    expect(inset()).toEqual([0, 0, 0, 0]);

    act(() => result.current.showOverviewPoint(0.5, 0.5));
    const [x, y, scale] = middle() as [number, number, number];
    expect([x, y]).toEqual([500, 2000]);
    const [, top, , bottom] = inset() as [number, number, number, number];
    expect(top).toBeCloseTo(bottom);
    expect(100 - top - bottom).toBeCloseTo((600 / scale / 4000) * 100);
  });
});

describe("coming back to a drawing", () => {
  it("restores where the reader left it, also in other room", () => {
    const views: KeptViews = new Map();
    const first = setupDrawing({ views });
    act(() => first.result.current.showSection(1));
    const left = first.middle();
    first.unmount();

    const again = setupDrawing({ views });
    expect(again.middle()).toEqual(left);
    expect(again.result.current.section).toBe(1);
    again.unmount();

    const smaller = setupDrawing({
      views,
      bounds: { ...CONTAINER_BOUNDS, width: 600, height: 400 },
    });
    expect(smaller.middle()).toEqual(left);
  });

  it("keeps the restored view within the drawing's bounds", () => {
    const views: KeptViews = new Map();
    const first = setupDrawing({
      views,
      bounds: { ...CONTAINER_BOUNDS, width: 300, height: 300 },
    });
    act(() => first.result.current.stepZoom(1.5));
    act(() => first.result.current.showOverviewPoint(0, 0));
    first.unmount();
    const { diagram } = setupDrawing({ views });
    const { x, y } = readView(diagram);
    expect(x).toBeLessThanOrEqual(160);
    expect(y).toBeLessThanOrEqual(160);
  });

  it("starts clean for another drawing, and when the view was never moved", () => {
    const views: KeptViews = new Map();
    const first = setupDrawing({ views });
    const start = first.middle();
    expect(views.size).toBe(0);
    act(() => first.result.current.showSection(1));
    first.unmount();
    expect(setupDrawing({ views, drawing: "changed" }).middle()).toEqual(start);
  });

  it("fits the whole drawing again after Fit, in whatever room there is", () => {
    const views: KeptViews = new Map();
    const first = setupDrawing({ views });
    act(() => first.result.current.fitDiagram(true, true));
    first.resizeTo(800, 448);
    expect(first.middle()).toEqual([500, 2000, 0.1]);
    first.unmount();
    expect(setupDrawing({ views }).middle()).toEqual([500, 2000, 0.138]);
  });

  it("finds the sections once a hidden drawing is shown", () => {
    const { result, resizeTo } = setupDrawing({
      bounds: { ...CONTAINER_BOUNDS, width: 0, height: 0 },
    });
    expect(result.current.sections).toEqual([]);
    resizeTo(1000, 600);
    expect(result.current.sections).toHaveLength(2);
  });
});
