import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DiagramStreamState } from "~/features/diagram/types";
import { RepositoryWorkspace } from "./repository-workspace";

const renders = new Map<
  string,
  {
    onRenderComplete?: () => void;
    onRenderError?: (message: string) => void;
    views?: unknown;
    selectable?: ReadonlyMap<string, string>;
    selection?: { id: string; reveal: boolean } | null;
    stop?: { ids: readonly string[] } | null;
    onSelect?: (id: string) => void;
  }
>();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("next/dynamic", () => ({
  default:
    () =>
    (props: {
      chart: string;
      onRenderComplete?: () => void;
      onRenderError?: (message: string) => void;
      views?: unknown;
    }) => {
      renders.set(props.chart, props);
      return (
        <div data-testid={`chart-${props.chart}`} className="mermaid">
          <svg data-chart={props.chart} />
        </div>
      );
    },
}));
afterEach(() => {
  cleanup();
  renders.clear();
  vi.clearAllMocks();
  vi.useRealTimers();
});
const props = {
  repository: "acme/demo",
  loading: false,
  onRegenerate: vi.fn(),
  onCancel: vi.fn(),
  onRenderError: vi.fn(),
};
const cached: DiagramStreamState = {
  status: "complete",
  diagram: "old",
  explanation: "An API calls a database.",
  sourceFileCount: 12,
};
const finish = (chart: string) =>
  act(() => renders.get(chart)?.onRenderComplete?.());
const visible = (chart: string) =>
  expect(screen.getByTestId(`chart-${chart}`).parentElement).toHaveAttribute(
    "data-diagram-visible",
    "true",
  );

describe("repository generation workspace", () => {
  it("tells the readout below when the stored diagram is drawn and when a run starts", () => {
    const { container, rerender } = render(
      <RepositoryWorkspace {...props} state={cached} />,
    );
    const workspace = container.querySelector("[data-repository-workspace]")!;
    expect(workspace).toHaveAttribute("data-opening", "true");
    expect(workspace).toHaveAttribute("data-live-run", "false");
    finish("old");
    expect(workspace).toHaveAttribute("data-opening", "false");
    rerender(
      <RepositoryWorkspace
        {...props}
        loading
        state={{ status: "started", startedAt: 1 }}
      />,
    );
    expect(workspace).toHaveAttribute("data-live-run", "true");
  });

  it("restores a saved diagram without replaying generation activity", () => {
    render(<RepositoryWorkspace {...props} state={cached} />);
    expect(
      screen.getByRole("heading", {
        name: "acme/demo Architecture map",
        level: 1,
      }),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Export" })).toBeDisabled();
    expect(screen.queryByText("Drawing your diagram")).not.toBeInTheDocument();
    expect(screen.queryByText("12 source files read")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Loading diagram");
    expect(screen.getByRole("status")).toHaveClass("sr-only");
    expect(screen.queryByText("Loading diagram…")).not.toBeInTheDocument();
    finish("old");
    expect(screen.getByRole("button", { name: "Export" })).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Drawing your diagram" }),
    ).not.toBeInTheDocument();
    const activity = screen.getByRole("button", { name: "Info" });
    expect(activity).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(activity);
    expect(activity).toHaveAttribute("aria-expanded", "true");
    expect(
      document.getElementById(activity.getAttribute("aria-controls")!),
    ).toHaveTextContent("12 source files read");
  });
  it("keeps saved generation time and cost in Info, including after a cancelled replacement", () => {
    const savedAt = new Date("2026-09-18T08:32:40Z");
    const cost = {
      kind: "actual" as const,
      approximate: false,
      amountUsd: 0.0076,
      display: "$0.0076 USD",
      pricingModel: "test",
      usage: { inputTokens: 10, outputTokens: 10, totalTokens: 20 },
    };
    const { rerender } = render(
      <RepositoryWorkspace
        {...props}
        lastGenerated={savedAt}
        state={{ ...cached, costSummary: cost }}
      />,
    );
    expect(
      screen.queryByText("Actual cost: $0.0076 USD"),
    ).not.toBeInTheDocument();
    finish("old");
    expect(
      screen.queryByRole("region", { name: "Info" }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Info" }));
    expect(screen.getByRole("region", { name: "Info" })).toHaveTextContent(
      "Actual cost: $0.0076 USD",
    );
    expect(document.querySelector("time")).toHaveAttribute(
      "dateTime",
      savedAt.toISOString(),
    );
    expect(screen.getByRole("button", { name: "Info" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(screen.getByText("Actual cost: $0.0076 USD")).toBeVisible();
    rerender(
      <RepositoryWorkspace
        {...props}
        state={{
          status: "error",
          errorCode: "GENERATION_CANCELLED",
          startedAt: 20,
          costSummary: { ...cost, display: "$0.9999 USD" },
        }}
      />,
    );
    expect(screen.getByText("Actual cost: $0.0076 USD")).toBeVisible();
    expect(
      screen.queryByText("Actual cost: $0.9999 USD"),
    ).not.toBeInTheDocument();
  });
  it("uses a quiet loading state during a repository lookup", () => {
    render(
      <RepositoryWorkspace {...props} loading state={{ status: "idle" }} />,
    );
    expect(screen.getByRole("status")).toHaveTextContent("Loading diagram");
    expect(screen.queryByRole("heading", { level: 2 })).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Info" }),
    ).not.toBeInTheDocument();
  });
  it("keeps the previous result through streaming and waits for the replacement render", () => {
    const { rerender } = render(
      <RepositoryWorkspace {...props} state={cached} />,
    );
    finish("old");
    screen.getByRole("button", { name: "Regenerate" }).focus();
    fireEvent.click(screen.getByRole("button", { name: "Regenerate" }));
    expect(props.onRegenerate).toHaveBeenCalledOnce();
    rerender(
      <RepositoryWorkspace
        {...props}
        loading
        state={{ status: "started", startedAt: 10 }}
      />,
    );
    visible("old");
    expect(
      screen.getByRole("button", { name: "Stop generation" }),
    ).toHaveFocus();
    expect(
      screen.getByRole("button", { name: "Stop generation" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Export" }),
    ).not.toBeInTheDocument();
    rerender(
      <RepositoryWorkspace
        {...props}
        state={{ status: "complete", startedAt: 10, diagram: "new" }}
      />,
    );
    visible("old");
    expect(screen.getByTestId("chart-new").parentElement).toHaveAttribute(
      "inert",
    );
    finish("new");
    visible("new");
    expect(screen.getByRole("button", { name: "Regenerate" })).toHaveFocus();
    expect(screen.queryByTestId("chart-old")).not.toBeInTheDocument();
  });
  it("requires a fresh render for identical output from another run", () => {
    const { rerender } = render(
      <RepositoryWorkspace {...props} state={cached} />,
    );
    finish("old");
    rerender(
      <RepositoryWorkspace {...props} state={{ ...cached, startedAt: 20 }} />,
    );
    expect(
      screen.getByRole("heading", { name: "Drawing your diagram" }),
    ).toBeInTheDocument();
    expect(screen.getAllByTestId("chart-old")).toHaveLength(2);
    finish("old");
    expect(screen.getAllByTestId("chart-old")).toHaveLength(1);
    expect(screen.getByRole("status")).toHaveTextContent("Diagram ready");
  });
  it.each(["GENERATION_CANCELLED", "STREAM_FAILED"])(
    "retains the previous diagram after %s",
    (errorCode) => {
      const { rerender } = render(
        <RepositoryWorkspace {...props} state={cached} />,
      );
      finish("old");
      rerender(
        <RepositoryWorkspace
          {...props}
          loading
          state={{ status: "started", startedAt: 20 }}
        />,
      );
      fireEvent.click(screen.getByRole("button", { name: "Stop generation" }));
      expect(props.onCancel).toHaveBeenCalledOnce();
      rerender(
        <RepositoryWorkspace
          {...props}
          state={{
            status: "error",
            startedAt: 20,
            errorCode,
            error: "Connection interrupted.",
          }}
        />,
      );
      visible("old");
      expect(
        screen.getByRole("button", { name: "Export" }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: "Regenerate" }),
      ).toBeInTheDocument();
    },
  );
  it("does not discard a valid result when its replacement fails to render", () => {
    const { rerender } = render(
      <RepositoryWorkspace {...props} state={cached} />,
    );
    finish("old");
    rerender(
      <RepositoryWorkspace
        {...props}
        state={{ status: "complete", startedAt: 20, diagram: "broken" }}
      />,
    );
    act(() => renders.get("broken")?.onRenderError?.("Invalid graph"));
    visible("old");
    expect(screen.queryByTestId("chart-broken")).not.toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Couldn’t display the diagram",
    );
    expect(props.onRenderError).toHaveBeenCalledWith("Invalid graph");
  });
  it("distinguishes a healthy long wait from a connection without updates", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(100_000));
    const { rerender } = render(
      <RepositoryWorkspace
        {...props}
        loading
        state={{
          status: "explanation_sent",
          startedAt: 60_000,
          lastActivityAt: 99_000,
        }}
      />,
    );
    expect(
      screen.getByText("Still working · receiving updates"),
    ).toBeInTheDocument();
    rerender(
      <RepositoryWorkspace
        {...props}
        loading
        state={{
          status: "explanation_sent",
          startedAt: 60_000,
          lastActivityAt: 61_000,
        }}
      />,
    );
    expect(
      screen.getByRole("heading", { name: "Waiting for an update" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Still working · receiving updates"),
    ).not.toBeInTheDocument();
  });
  it("opens export with keyboard-accessible actions and restores focus on Escape", () => {
    render(<RepositoryWorkspace {...props} state={cached} />);
    finish("old");
    const trigger = screen.getByRole("button", { name: "Export" });
    fireEvent.click(trigger);
    expect(
      screen.getByRole("button", { name: "Download PNG" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Copy Mermaid" }),
    ).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(
      screen.queryByRole("button", { name: "Download PNG" }),
    ).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });
  it("keeps the diagram as the default view and opens the explainer video on request", () => {
    const { rerender } = render(
      <RepositoryWorkspace {...props} state={cached} />,
    );
    finish("old");
    expect(
      screen.queryByRole("button", { name: /^Video/ }),
    ).not.toBeInTheDocument();
    rerender(
      <RepositoryWorkspace
        {...props}
        state={cached}
        video={<p>explainer panel</p>}
      />,
    );
    const toggle = screen.getByRole("button", { name: /^Video/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("explainer panel")).not.toBeInTheDocument();
    visible("old");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(
      document.getElementById(toggle.getAttribute("aria-controls")!),
    ).toHaveTextContent("explainer panel");
    visible("old");
    fireEvent.click(toggle);
    expect(screen.queryByText("explainer panel")).not.toBeInTheDocument();
  });
  it("shows real counts, and leaves them out when the map has none", () => {
    const node = (id: string) => ({
      id,
      label: id,
      type: "component",
      description: null,
      groupId: null,
      path: null,
      shape: null,
    });
    const { unmount } = render(
      <RepositoryWorkspace
        {...props}
        state={{
          ...cached,
          graph: {
            groups: [],
            nodes: [node("a"), node("b")],
            edges: [{ from: "a", to: "b", label: null, description: null }],
          } as never,
        }}
      />,
    );
    finish("old");
    expect(screen.getByText("2 components · 1 connection")).toBeVisible();
    unmount();
    render(<RepositoryWorkspace {...props} state={cached} />);
    finish("old");
    expect(screen.queryByText(/components? ·/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Export" })).toBeEnabled();
  });
  it("opens one panel at a time beside the same drawing, and asks for nothing", () => {
    const fetchMock = vi.fn(async () => Response.json({ status: "missing" }));
    vi.stubGlobal("fetch", fetchMock);
    render(
      <RepositoryWorkspace
        {...props}
        state={cached}
        video={<p>explainer panel</p>}
      />,
    );
    finish("old");
    const chart = screen.getByTestId("chart-old");
    const requests = fetchMock.mock.calls.length;
    const expanded = () =>
      screen
        .queryAllByRole("button", { expanded: true })
        .filter((button) => !button.closest("nav"))
        .map((button) => button.textContent);
    for (const name of ["Info", "Video", "Story"]) {
      fireEvent.click(screen.getByRole("button", { name }));
      expect(expanded()).toEqual([name]);
    }
    fireEvent.click(screen.getByRole("button", { name: "Close panel" }));
    expect(expanded()).toEqual([]);
    expect(screen.getByRole("button", { name: "Story" })).toHaveFocus();
    for (const name of ["System", "Collapse diagrams", "Expand diagrams"])
      fireEvent.click(screen.getByRole("button", { name }));
    expect(screen.getByTestId("chart-old")).toBe(chart);
    expect(props.onRegenerate).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(requests);
    vi.unstubAllGlobals();
  });
  it("remembers the views of all types together, and for this page only", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          status: "ready",
          stale: false,
          record: {
            version: 1,
            repository: "acme/demo",
            ref: "a".repeat(40),
            model: null,
            mermaid: "classes",
            summary: "",
            evidence: {},
            generatedAt: "2026-12-01T00:00:00Z",
            diagramGeneratedAt: "2026-12-01T00:00:00Z",
          },
        }),
      ),
    );
    const page = render(<RepositoryWorkspace {...props} state={cached} />);
    finish("old");
    const { views } = renders.get("old")!;
    expect(views).toBeInstanceOf(Map);
    fireEvent.click(screen.getByRole("button", { name: "Class diagram" }));
    await screen.findByTestId("chart-classes");
    expect(renders.get("classes")!.views).toBe(views);
    page.unmount();
    render(<RepositoryWorkspace {...props} state={cached} />);
    expect(renders.get("old")!.views).not.toBe(views);
    vi.unstubAllGlobals();
  });
  describe("phone drawer", () => {
    let phone = true;
    let cross = () => {};
    const trigger = () =>
      screen.getByRole("button", { name: "Show all diagrams" });
    const drawer = () => screen.queryByRole("dialog", { name: "Diagrams" });
    const row = (name: string) =>
      within(drawer()!).getByRole("button", { name });
    const open = () => {
      phone = true;
      vi.stubGlobal("matchMedia", () => ({
        get matches() {
          return phone;
        },
        addEventListener: (_: string, listener: () => void) =>
          (cross = listener),
        removeEventListener: () => (cross = () => {}),
      }));
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => Response.json({ status: "missing" })),
      );
      render(<RepositoryWorkspace {...props} state={cached} />);
      finish("old");
      trigger().focus();
      fireEvent.click(trigger());
    };
    afterEach(() => vi.unstubAllGlobals());

    it("starts at the current type and hides the page behind it", () => {
      open();
      expect(row("Architecture map")).toHaveFocus();
      expect(within(drawer()!).getAllByRole("button")).toHaveLength(18);
      expect(
        screen.getByTestId("chart-old").closest('[aria-hidden="true"]'),
      ).not.toBeNull();
    });

    it("selects a type, closes and returns the focus", async () => {
      open();
      fireEvent.click(row("Sequence"));
      expect(drawer()).toBeNull();
      expect(
        screen.getByRole("heading", { name: "acme/demo Sequence" }),
      ).toBeVisible();
      await waitFor(() => expect(trigger()).toHaveFocus());
    });

    it.each([
      ["Escape", () => fireEvent.keyDown(drawer()!, { key: "Escape" })],
      ["the close button", () => fireEvent.click(row("Close diagrams"))],
      ["the current type", () => fireEvent.click(row("Architecture map"))],
    ])("closes with %s and changes nothing", async (_, dismiss) => {
      open();
      const chart = screen.getByTestId("chart-old");
      dismiss();
      expect(drawer()).toBeNull();
      expect(screen.getByTestId("chart-old")).toBe(chart);
      visible("old");
      await waitFor(() => expect(trigger()).toHaveFocus());
    });

    it("closes when the sidebar comes back, and shares its folded groups", async () => {
      open();
      fireEvent.click(row("Data"));
      phone = false;
      act(() => cross());
      expect(drawer()).toBeNull();
      expect(document.body).not.toHaveAttribute("data-scroll-locked");
      expect(document.body.style.pointerEvents).not.toBe("none");
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Collapse diagrams" }),
        ).toHaveFocus(),
      );
      expect(screen.getByRole("button", { name: "Data" })).toHaveAttribute(
        "aria-expanded",
        "false",
      );
    });
  });
  it("reads the story again for a new map", async () => {
    const fetchMock = vi.fn(async () => Response.json({ status: "missing" }));
    vi.stubGlobal("fetch", fetchMock);
    const { rerender } = render(
      <RepositoryWorkspace {...props} state={cached} />,
    );
    finish("old");
    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    rerender(
      <RepositoryWorkspace
        {...props}
        state={{ status: "complete", startedAt: 20, diagram: "new" }}
      />,
    );
    finish("new");
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    vi.unstubAllGlobals();
  });
  it("retains example regeneration protection", () => {
    render(
      <RepositoryWorkspace {...props} regenerateDisabled state={cached} />,
    );
    finish("old");
    expect(screen.getByRole("button", { name: "Regenerate" })).toBeDisabled();
  });

  describe("the parts of the map", () => {
    const node = (id: string, label: string, path: string | null) => ({
      id,
      label,
      type: "service",
      description: null,
      groupId: null,
      path,
      shape: null,
    });
    const url = "https://github.com/acme/demo/blob/0123abc/src/page.ts";
    const diagram = `flowchart TD\nclick node_page "${url}"`;
    const map: DiagramStreamState = {
      status: "complete",
      diagram,
      graph: {
        groups: [],
        nodes: [
          node("page", "Handler", "src/page.ts"),
          node("api", "Handler", "src/api.ts"),
          node("user", "Visitor", null),
        ],
        edges: [],
      },
    };
    let header: HTMLElement;
    beforeEach(() => {
      header = document.createElement("div");
      header.id = "workspace-actions";
      document.body.append(header);
      vi.stubGlobal("matchMedia", () => ({ matches: false }));
    });
    afterEach(() => {
      cleanup();
      header.remove();
      vi.unstubAllGlobals();
    });
    const open = (story: object = { status: "missing" }) => {
      vi.stubGlobal("fetch", async () => Response.json(story));
      const view = render(<RepositoryWorkspace {...props} state={map} />);
      finish(diagram);
      return view;
    };
    const chart = () => renders.get(diagram)!;
    const about = (name: string) =>
      screen.queryByRole("region", { name: `About ${name}` });
    const index = () => screen.getByRole("button", { name: "Diagram index" });

    it("shows a part chosen in the drawing or by name, with its own file", async () => {
      open();
      act(() => chart().onSelect!("node_page"));
      expect(about("Handler")).toHaveFocus();
      expect(chart().selection).toMatchObject({
        id: "node_page",
        reveal: false,
      });
      expect(screen.getByRole("link", { name: "src/page.ts" })).toHaveAttribute(
        "href",
        url,
      );
      fireEvent.click(screen.getByRole("button", { name: "Close details" }));
      expect(about("Handler")).toBeNull();
      expect(chart().selection).toBeNull();

      // The other part of that name, which has no stored link.
      fireEvent.click(index());
      const dialog = screen.getByRole("dialog", { name: "Component index" });
      expect(within(dialog).getAllByRole("listitem")).toHaveLength(3);
      fireEvent.click(
        within(dialog).getByRole("button", { name: /src\/api\.ts/ }),
      );
      expect(chart().selection).toMatchObject({ id: "node_api", reveal: true });
      await waitFor(() => expect(about("Handler")).toHaveFocus());
      expect(about("Handler")).toHaveTextContent("src/api.ts");
      expect(within(about("Handler")!).queryByRole("link")).toBeNull();
      fireEvent.keyDown(about("Handler")!, { key: "Escape" });
      expect(about("Handler")).toBeNull();
      expect(index()).toHaveFocus();
    });

    it("filters by name and file, keeps the numbers and says when nothing matches", async () => {
      open();
      fireEvent.click(index());
      const field = screen.getByRole("searchbox");
      fireEvent.change(field, { target: { value: " API " } });
      expect(screen.getAllByRole("listitem")).toHaveLength(1);
      expect(screen.getByRole("listitem")).toHaveTextContent(/^02Handler/);
      fireEvent.change(field, { target: { value: "handler nope" } });
      expect(screen.getByText("Nothing matches “handler nope”.")).toBeVisible();
      expect(screen.queryByRole("listitem")).toBeNull();
      fireEvent.keyDown(field, { key: "Escape" });
      await waitFor(() => expect(index()).toHaveFocus());
      fireEvent.click(index());
      expect(screen.getAllByRole("listitem")).toHaveLength(3);
    });

    it("adds what the story says, with the story's link to a file both name", async () => {
      const cited = "https://github.com/acme/demo/blob/feed/src/page.ts";
      open({
        status: "ready",
        story: {
          summary: "A shop.",
          ref: "feed",
          steps: [],
          parts: {
            page: {
              text: "Lists the goods.",
              grounded: true,
              evidence: [{ path: "src/page.ts", url: cited }],
            },
          },
        },
      });
      await screen.findByText("A shop.");
      act(() => chart().onSelect!("node_page"));
      const part = within(about("Handler")!);
      expect(part.getByText("Lists the goods.")).toBeVisible();
      expect(part.getByText("Based on this part's own code")).toBeVisible();
      expect(part.getAllByRole("link")).toHaveLength(1);
      expect(part.getByRole("link")).toHaveAttribute("href", cited);
      act(() => chart().onSelect!("node_user"));
      expect(within(about("Visitor")!).queryByText(/Based on/)).toBeNull();
    });

    it("lets a menu above the details take Escape first, and another type clear them", () => {
      open();
      act(() => chart().onSelect!("node_user"));
      fireEvent.click(screen.getByRole("button", { name: "Export" }));
      fireEvent.keyDown(document.activeElement!, { key: "Escape" });
      expect(about("Visitor")).toBeVisible();
      fireEvent.click(screen.getByRole("button", { name: "Folder map" }));
      expect(about("Visitor")).toBeNull();
      expect(
        screen.queryByRole("button", { name: "Diagram index" }),
      ).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Architecture map" }));
      expect(about("Visitor")).toBeNull();
      expect(chart().selection).toBeNull();
    });

    describe("the tour", () => {
      const file = { path: "src/page.ts", url };
      const steps = [
        { title: "Open", text: "It opens.", nodeIds: ["page"] },
        { title: "Work", text: "It works.", nodeIds: ["api", "user"] },
        // Not in the drawing.
        { title: "Send", text: "It is sent.", nodeIds: ["gone"] },
      ].map((step, index) => ({
        ...step,
        evidence: index === 0 ? [file] : [],
      }));
      const told = {
        status: "ready",
        story: { summary: "A shop.", ref: "feed", steps, parts: {} },
      };
      const button = (name: string) => screen.getByRole("button", { name });
      const click = (name: string) => fireEvent.click(button(name));
      const tour = () => screen.queryByRole("region", { name: "Guided tour" });
      const start = async () => {
        const view = open(told);
        fireEvent.click(
          await screen.findByRole("button", { name: "Take tour" }),
        );
        return view;
      };
      afterEach(() => window.history.replaceState(null, "", "/"));

      it("goes through the steps without asking for the story again", async () => {
        await start();
        const asked = vi.fn();
        vi.stubGlobal("fetch", asked);
        expect(tour()).toHaveFocus();
        expect(tour()).toHaveTextContent("1 of 3");
        expect(chart().stop).toEqual({ ids: ["node_page"] });
        expect(button("Previous step")).toBeDisabled();
        expect(within(tour()!).getByRole("link")).toHaveAttribute("href", url);

        const next = button("Next");
        fireEvent.click(next);
        expect(tour()).toHaveTextContent("2 of 3");
        expect(chart().stop).toEqual({ ids: ["node_api", "node_user"] });
        expect(within(tour()!).queryByRole("link")).toBeNull();
        button("Previous step").focus();
        click("Previous step");
        expect(tour()).toHaveTextContent("1 of 3");
        expect(next).toHaveFocus();

        click("Next");
        click("Next");
        expect(tour()).toHaveTextContent("3 of 3");
        expect(tour()).toHaveTextContent("It is sent.");
        click("Finish");
        expect(tour()).toBeNull();
        expect(chart().stop).toBeFalsy();
        expect(button("Take tour")).toHaveFocus();
        expect(asked).not.toHaveBeenCalled();
      });

      it("ends with End tour, Escape, another panel, a chosen part or another type", async () => {
        await start();
        const again = () => click("Take tour");
        click("End tour");
        expect(tour()).toBeNull();
        again();
        fireEvent.keyDown(tour()!, { key: "Escape" });
        expect(tour()).toBeNull();
        expect(button("Take tour")).toHaveFocus();
        again();
        click("Next");
        click("Story");
        expect(tour()).toBeNull();
        click("Start the tour");
        expect(tour()).toHaveTextContent("1 of 3");
        act(() => chart().onSelect!("node_user"));
        expect(tour()).toBeNull();
        expect(about("Visitor")).toBeVisible();
        expect(chart().stop).toBeFalsy();
        again();
        expect(about("Visitor")).toBeNull();
        click("Folder map");
        expect(tour()).toBeNull();
        expect(chart().stop).toBeFalsy();
        expect(screen.queryByRole("button", { name: /tour/ })).toBeNull();
      });

      it("starts from a link, and is not offered without a story", async () => {
        window.history.replaceState(null, "", "/#tour");
        const { unmount } = open(told);
        await waitFor(() => expect(tour()).toHaveTextContent("1 of 3"));
        click("End tour");
        expect(tour()).toBeNull();
        unmount();

        open();
        await screen.findByRole("button", { name: "Tell me the story" });
        expect(tour()).toBeNull();
        expect(screen.queryByRole("button", { name: "Take tour" })).toBeNull();
      });

      it("leaves a story that comes too late, for a type or another map, alone", async () => {
        let answer = (_: Response) => {};
        vi.stubGlobal(
          "fetch",
          () => new Promise<Response>((resolve) => (answer = resolve)),
        );
        const { rerender } = render(
          <RepositoryWorkspace {...props} state={map} />,
        );
        finish(diagram);
        const late = answer;
        rerender(
          <RepositoryWorkspace
            {...props}
            state={{ ...map, startedAt: 20, diagram: "new" }}
          />,
        );
        finish("new");
        expect(answer).not.toBe(late);
        await act(async () => late(Response.json(told)));
        expect(screen.queryByRole("button", { name: "Take tour" })).toBeNull();
        const second = answer;
        click("Folder map");
        await act(async () => second(Response.json(told)));
        expect(screen.queryByRole("button", { name: "Take tour" })).toBeNull();
        expect(tour()).toBeNull();
      });
    });

    it("has no index for a map stored without its parts", () => {
      render(<RepositoryWorkspace {...props} state={cached} />);
      finish("old");
      expect(
        screen.queryByRole("button", { name: "Diagram index" }),
      ).toBeNull();
      expect(renders.get("old")!.selectable?.size).toBe(0);
    });
  });
});
