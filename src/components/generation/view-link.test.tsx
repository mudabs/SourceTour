import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { NO_STORED_MAP } from "~/features/diagram/view-link";
import { RepositoryWorkspace } from "./repository-workspace";

const drawn = new Map<string, (() => void) | undefined>();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("next/dynamic", () => ({
  default: () => (props: { chart: string; onRenderComplete?: () => void }) => {
    drawn.set(props.chart, props.onRenderComplete);
    return <div data-testid={`chart-${props.chart}`} className="mermaid" />;
  },
}));

const story = {
  summary: "A shop.",
  ref: "a".repeat(40),
  steps: [
    { title: "Fill the basket", text: "First.", nodeIds: [], evidence: [] },
    { title: "Pay", text: "Second.", nodeIds: [], evidence: [] },
  ],
  parts: {},
};
const classRecord = {
  kind: "class",
  version: 2,
  repository: "acme/demo",
  diagramGeneratedAt: "2026-12-01T00:00:00.000Z",
  generatedAt: "2026-12-02T00:00:00.000Z",
  ref: "a".repeat(40),
  model: null,
  mermaid: "classDiagram",
  summary: "2 types.",
  evidence: {},
};
let replies: Record<string, unknown>;
const fetchMock = vi.fn(async (url: string, _init?: RequestInit) =>
  Response.json(replies[url] ?? { status: "missing" }),
);
const actions = () =>
  fetchMock.mock.calls.map(
    ([url, init]) =>
      `${url} ${(JSON.parse(init!.body as string) as { action: string }).action}`,
  );

function open(fragment: string) {
  window.history.replaceState(null, "", `/acme/demo${fragment}`);
  render(
    <RepositoryWorkspace
      repository="acme/demo"
      loading={false}
      onRegenerate={vi.fn()}
      onCancel={vi.fn()}
      onRenderError={vi.fn()}
      state={{ status: "complete", diagram: "map", explanation: "" }}
    />,
  );
  act(() => drawn.get("map")?.());
}
const pressed = () =>
  screen
    .getAllByRole("button", { pressed: true })
    .map((button) => button.textContent);

beforeEach(() => {
  replies = {
    "/api/story": { status: "ready", story },
    "/api/diagram-kind": { status: "ready", stale: false, record: classRecord },
  };
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  window.history.replaceState(null, "", "/");
});

it("opens the tour on its first step", async () => {
  open("#tour");
  expect(
    await screen.findByRole("heading", { name: "Fill the basket" }),
  ).toBeVisible();
  expect(pressed()).toEqual(["Architecture map"]);

  // Leaving the tour does not start it again.
  fireEvent.click(screen.getByRole("button", { name: "Summary" }));
  expect(screen.getByRole("button", { name: "Start the tour" })).toBeVisible();
  expect(actions()).toEqual(["/api/story read"]);
});

it("offers the story, and makes nothing, when there is no tour", async () => {
  replies["/api/story"] = { status: "missing" };
  open("#tour");
  expect(
    await screen.findByRole("button", { name: "Tell me the story" }),
  ).toBeVisible();
  expect(actions()).toEqual(["/api/story read"]);
});

it("opens a diagram type straight away", async () => {
  open("#class");
  expect(await screen.findByTestId("chart-classDiagram")).toBeInTheDocument();
  expect(pressed()).toEqual(["Class diagram"]);
  expect(actions()).toEqual(["/api/diagram-kind read"]);
});

it.each([
  [
    "a missing",
    { status: "missing" },
    () => screen.findByRole("button", { name: "Make the Class diagram" }),
  ],
  [
    "a stale",
    { status: "ready", stale: true, record: classRecord },
    () => screen.findByTestId("chart-classDiagram"),
  ],
  [
    "an unavailable",
    { status: "unavailable", reason: "No types were found." },
    () => screen.findByText(/No types were found/),
  ],
])("shows %s type's own state and makes nothing", async (_, reply, find) => {
  replies["/api/diagram-kind"] = reply;
  open("#class");
  expect(await find()).toBeInTheDocument();
  expect(actions()).toEqual(["/api/diagram-kind read"]);
  expect(
    screen.getByRole("button", { name: "Architecture map" }),
  ).toBeEnabled();
});

it.each(["#map", "#class", "#tour"])(
  "scrolls to the view for %s only when it starts off screen",
  async (fragment) => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const top = vi
      .spyOn(Element.prototype, "getBoundingClientRect")
      .mockReturnValue({ top: 100 } as DOMRect);
    const settled = async () => {
      if (fragment !== "#class")
        return void (await screen.findByRole("region", { name: "Story" }));
      await screen.findByTestId("chart-classDiagram");
      // Drawn twice, as after a theme change.
      act(() => drawn.get("classDiagram")?.());
      act(() => drawn.get("classDiagram")?.());
    };

    open(fragment);
    await settled();
    expect(scroll).not.toHaveBeenCalled();

    cleanup();
    top.mockReturnValue({ top: 932 } as DOMRect);
    open(fragment);
    await settled();
    expect(scroll).toHaveBeenCalledExactlyOnceWith({ block: "start" });
    top.mockRestore();
  },
);

it("lets the visitor choose another view and forgets the link", async () => {
  open("?from=x#class");
  await screen.findByTestId("chart-classDiagram");
  fireEvent.click(screen.getByRole("button", { name: "Architecture map" }));
  expect(pressed()).toEqual(["Architecture map"]);
  expect(window.location.href).toMatch(/\/acme\/demo\?from=x$/);
});

it("follows a changed fragment", async () => {
  open("#class");
  await screen.findByTestId("chart-classDiagram");
  act(() => {
    window.history.replaceState(null, "", "/acme/demo#tour");
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
  expect(
    await screen.findByRole("heading", { name: "Fill the basket" }),
  ).toBeVisible();
});

it.each(["", "#map", "#nonsense", "#constructor"])(
  "shows the map for %s",
  async (fragment) => {
    open(fragment);
    expect(
      await screen.findByRole("button", { name: "Start the tour" }),
    ).toBeVisible();
    expect(pressed()).toEqual(["Architecture map"]);
  },
);

it("offers to make a map that is not stored", () => {
  const onRegenerate = vi.fn();
  window.history.replaceState(null, "", "/acme/demo#class");
  render(
    <RepositoryWorkspace
      repository="acme/demo"
      loading={false}
      onRegenerate={onRegenerate}
      onCancel={vi.fn()}
      onRenderError={vi.fn()}
      state={{ status: "error", error: "None yet.", errorCode: NO_STORED_MAP }}
    />,
  );
  expect(screen.getByRole("alert")).toHaveTextContent("No diagram yet");
  fireEvent.click(screen.getByRole("button", { name: /Make the diagram/ }));
  expect(onRegenerate).toHaveBeenCalledOnce();
  expect(window.location.hash).toBe("");
});
