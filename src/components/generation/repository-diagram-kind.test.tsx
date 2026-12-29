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
import type { DiagramKindResponse } from "~/features/diagram/kinds";
import type { DiagramStreamState } from "~/features/diagram/types";
import { RepositoryWorkspace } from "./repository-workspace";

const completions = new Map<string, () => void>();
const failures = new Map<string, (message: string) => void>();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("next/dynamic", () => ({
  default:
    () =>
    (props: {
      chart: string;
      onRenderComplete?: () => void;
      onRenderError?: (message: string) => void;
      selectable?: ReadonlyMap<string, string>;
      onSelect?: (id: string) => void;
    }) => {
      if (props.onRenderComplete)
        completions.set(props.chart, props.onRenderComplete);
      if (props.onRenderError) failures.set(props.chart, props.onRenderError);
      return (
        <div data-testid={`chart-${props.chart}`} className="mermaid">
          <svg />
          {/* Stands in for selecting an element in the drawn diagram. */}
          {[...(props.selectable ?? [])].map(([id, name]) => (
            <button key={id} type="button" onClick={() => props.onSelect?.(id)}>
              {`Chart: ${name}`}
            </button>
          ))}
        </div>
      );
    },
}));

const { exportPng } = vi.hoisted(() => ({
  exportPng: vi.fn(async (_svg: SVGSVGElement) => undefined),
}));
vi.mock("~/features/diagram/export", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  exportMermaidSvgAsPng: exportPng,
}));

const testKinds = [
  {
    id: "test",
    label: "Test diagram",
    description: "What the test diagram shows.",
  },
];
const record = {
  kind: "test",
  version: 1,
  repository: "acme/demo",
  diagramGeneratedAt: "2026-12-01T00:00:00.000Z",
  generatedAt: "2026-12-02T00:00:00.000Z",
  ref: "a".repeat(40),
  model: null,
  mermaid: "flowchart TD; a --> b",
  summary: "2 of the 2 files read import one another.",
  evidence: {},
};
let replies: DiagramKindResponse[];
const fetchMock = vi.fn(async (url: string, _init?: RequestInit) =>
  Response.json(
    url === "/api/diagram-kind" ? replies.shift() : { status: "missing" },
  ),
);
const writeText = vi.fn(async () => undefined);

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });
});
afterEach(() => {
  cleanup();
  completions.clear();
  failures.clear();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function openKind() {
  render(
    <RepositoryWorkspace
      repository="acme/demo"
      loading={false}
      onRegenerate={vi.fn()}
      onCancel={vi.fn()}
      onRenderError={vi.fn()}
      state={{ status: "complete", diagram: "map", explanation: "" }}
      readme={{ owner: "acme", repo: "demo" }}
      kinds={testKinds}
    />,
  );
  act(() => completions.get("map")?.());
  fireEvent.click(screen.getByRole("button", { name: "Test diagram" }));
}

describe("diagram types on the repository page", () => {
  it("keeps the architecture map as the default", () => {
    replies = [];
    render(
      <RepositoryWorkspace
        repository="acme/demo"
        loading={false}
        onRegenerate={vi.fn()}
        onCancel={vi.fn()}
        onRenderError={vi.fn()}
        state={{ status: "complete", diagram: "map", explanation: "" }}
        kinds={testKinds}
      />,
    );
    act(() => completions.get("map")?.());
    expect(
      screen.getByRole("button", { name: "Architecture map" }),
    ).toHaveAttribute("aria-pressed", "true");
  });

  it("makes, shows and exports another diagram type", async () => {
    replies = [
      { status: "missing" },
      { status: "ready", stale: false, record },
    ];
    openKind();
    fireEvent.click(
      await screen.findByRole("button", { name: "Make the Test diagram" }),
    );
    const chart = await screen.findByTestId(`chart-${record.mermaid}`);
    // The panel says what the type shows and what this diagram found.
    expect(screen.getByText(record.summary)).not.toBeVisible();
    const details = screen.getByRole("button", { name: "Details" });
    await waitFor(() => expect(details).toBeEnabled());
    fireEvent.click(details);
    expect(screen.getByText("What the test diagram shows.")).toBeVisible();
    expect(screen.getByText(record.summary)).toBeVisible();
    expect(chart.parentElement).toHaveAttribute("data-diagram-visible", "true");
    expect(screen.getByTestId("chart-map").closest("[hidden]")).not.toBeNull();
    // PNG export draws the one visible diagram, so the map must not count as visible.
    expect(
      document.querySelectorAll('[data-diagram-visible="true"]'),
    ).toHaveLength(1);
    expect(JSON.parse(fetchMock.mock.lastCall![1]!.body as string)).toEqual({
      username: "acme",
      repo: "demo",
      kind: "test",
      action: "generate",
    });

    const exportButton = screen.getByRole("button", { name: "Export" });
    // Made, but not on the screen yet.
    expect(exportButton).toBeDisabled();
    act(() => completions.get(record.mermaid)!());
    expect(exportButton).toBeEnabled();
    // Choosing the type already shown keeps it exportable.
    fireEvent.click(screen.getByRole("button", { name: "Test diagram" }));
    expect(exportButton).toBeEnabled();
    fireEvent.click(exportButton);
    // README embeds show the map, so they are not offered for other types.
    expect(screen.queryByRole("button", { name: "README picture" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Copy Mermaid" }));
    expect(writeText).toHaveBeenCalledWith(
      `%% Generated by https://gitdiagram.com/acme/demo\n${record.mermaid}`,
    );
  });

  it("shows a selected part with what was read and the files it comes from", async () => {
    replies = [
      { status: "missing" },
      {
        status: "ready",
        stale: false,
        record: {
          ...record,
          mermaid: 'erDiagram\n  e0["User"]',
          evidence: {
            e0: [
              {
                path: "prisma/schema.prisma",
                url: "https://github.com/acme/demo/blob/main/prisma/schema.prisma",
              },
            ],
          },
          parts: {
            e0: { title: "User", lines: ["Fields (1):", "id: String (PK)"] },
            e1: { title: "Post", lines: ["Fields (0):"] },
          },
        },
      },
    ];
    openKind();
    fireEvent.click(
      await screen.findByRole("button", { name: "Make the Test diagram" }),
    );
    await screen.findByTestId(/chart-erDiagram/);
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Chart: Show details for User",
      }),
    );
    const user = screen.getByRole("region", { name: "About User" });
    expect(user).toHaveFocus();
    expect(within(user).getByText("id: String (PK)")).toBeVisible();
    expect(
      within(user).getByRole("link", { name: "prisma/schema.prisma" }),
    ).toHaveAttribute(
      "href",
      "https://github.com/acme/demo/blob/main/prisma/schema.prisma",
    );

    // A part without a cited file links nowhere.
    fireEvent.click(
      screen.getByRole("button", { name: "Chart: Show details for Post" }),
    );
    expect(screen.queryByRole("region", { name: "About User" })).toBeNull();
    const post = screen.getByRole("region", { name: "About Post" });
    expect(within(post).getByText("Fields (0):")).toBeVisible();
    expect(within(post).queryByRole("link")).toBeNull();

    // One panel at a time, and another diagram has no use for the choice.
    fireEvent.click(screen.getByRole("button", { name: "Details" }));
    expect(screen.queryByRole("region", { name: "About Post" })).toBeNull();
  });

  it("offers a sequence's messages by number, and tells equal ones apart", async () => {
    testKinds[0] = {
      ...testKinds[0]!,
      partsLabel: "Messages",
      partsInDiagram: false,
    } as never;
    const url = "https://github.com/acme/demo/blob/abc/a.ts";
    replies = [
      {
        status: "ready",
        stale: false,
        record: {
          ...record,
          evidence: { m1: [{ path: "a.ts", url }] },
          parts: {
            m1: { title: "1. A → B: call", lines: ["Source-cited: a.ts."] },
            m2: { title: "2. A → B: call", lines: ["Not source-cited."] },
          },
        },
      },
    ];
    try {
      openKind();
      const second = await screen.findByRole("button", {
        name: "Message 2: A → B: call",
      });
      fireEvent.click(second);
      expect(second).toHaveAttribute("aria-pressed", "true");
      const about = screen.getByRole("region", { name: "About A → B: call" });
      expect(about).toHaveTextContent("Not source-cited.");
      expect(within(about).queryByRole("link")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: /^Message 1:/ }));
      expect(second).toHaveAttribute("aria-pressed", "false");
      expect(screen.getByRole("link", { name: "a.ts" })).toHaveAttribute(
        "href",
        url,
      );
      fireEvent.keyDown(document.activeElement!, { key: "Escape" });
      expect(screen.queryByRole("region", { name: /^About/ })).toBeNull();
      expect(screen.getByRole("button", { name: /^Message 1:/ })).toHaveFocus();
    } finally {
      testKinds[0] = {
        id: "test",
        label: "Test diagram",
        description: "What the test diagram shows.",
      };
    }
  });

  it("drops the selected part when the diagram is replaced", async () => {
    const made = (title: string): DiagramKindResponse => ({
      status: "ready",
      stale: true,
      record: {
        ...record,
        mermaid: `flowchart TD; ${title}`,
        parts: { c0: { title, lines: [] } },
      },
    });
    replies = [made("Old"), made("New")];
    openKind();
    fireEvent.click(
      await screen.findByRole("button", { name: /details for Old/ }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Make it again" }));
    await screen.findByTestId("chart-flowchart TD; New");
    // The old drawing and its details stay until the new one is drawn.
    expect(screen.getByRole("region", { name: "About Old" })).toBeVisible();
    act(() => completions.get("flowchart TD; New")?.());
    expect(screen.queryByRole("region", { name: /^About/ })).toBeNull();
  });

  it("says a type is not available instead of drawing an empty diagram", async () => {
    replies = [
      { status: "missing" },
      { status: "unavailable", reason: "No schema files were found." },
    ];
    openKind();
    fireEvent.click(
      await screen.findByRole("button", { name: "Make the Test diagram" }),
    );
    expect(
      await screen.findByText(/Not available for this repository/),
    ).toBeVisible();
    expect(screen.getByText("No schema files were found.")).toBeVisible();
    // Nothing the reader can make, unlike a type that is only missing.
    expect(screen.queryByRole("button", { name: /Make|Try/ })).toBeNull();
    expect(screen.queryByTestId(/chart-flowchart/)).toBeNull();
    expect(screen.getByRole("button", { name: "Export" })).toBeDisabled();
  });

  it("offers to make a missing story, then makes the type from it", async () => {
    replies = [
      {
        status: "unavailable",
        story: "missing",
        reason:
          "This diagram starts from the map's story, and the map has no story yet.",
      },
      { status: "ready", stale: false, record },
    ];
    const story = vi.fn<() => Response>(() =>
      Response.json({ status: "ready", story: {} }),
    );
    fetchMock.mockImplementation(async (url: string) =>
      url === "/api/story" ? story() : Response.json(replies.shift()),
    );
    openKind();
    expect(
      await screen.findByText(/the map has no story yet/),
    ).not.toHaveTextContent("Not available");
    fireEvent.click(
      screen.getByRole("button", {
        name: "Make the story, then the Test diagram",
      }),
    );
    expect(
      await screen.findByTestId("chart-flowchart TD; a --> b"),
    ).toBeInTheDocument();
    const calls = fetchMock.mock.calls.map(([url, init]) => [
      url,
      JSON.parse(String(init?.body)).action,
    ]);
    // The map's own story panel reads the story before the type is opened.
    expect(
      calls.slice(calls.findIndex(([url]) => url === "/api/diagram-kind")),
    ).toEqual([
      ["/api/diagram-kind", "read"],
      ["/api/story", "generate"],
      ["/api/diagram-kind", "generate"],
    ]);
  });

  it("offers to remake a stale story, and says why when the story cannot be made", async () => {
    replies = [
      {
        status: "unavailable",
        story: "stale",
        reason: "The story was made for an earlier version of the map.",
      },
    ];
    fetchMock.mockImplementation(async (url: string) =>
      url === "/api/story"
        ? Response.json({ error: "Too many requests." }, { status: 429 })
        : Response.json(replies.shift()),
    );
    openKind();
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Remake the story, then the Test diagram",
      }),
    );
    expect(await screen.findByText("Too many requests.")).toBeInTheDocument();
    expect(
      fetchMock.mock.calls.filter(([url]) => url === "/api/diagram-kind"),
    ).toHaveLength(1);
  });

  it("shows the map again while it is regenerated", async () => {
    replies = [{ status: "ready", stale: false, record }];
    const { rerender } = render(
      <RepositoryWorkspace
        repository="acme/demo"
        loading={false}
        onRegenerate={vi.fn()}
        onCancel={vi.fn()}
        onRenderError={vi.fn()}
        state={{ status: "complete", diagram: "map", explanation: "" }}
        kinds={testKinds}
      />,
    );
    act(() => completions.get("map")?.());
    fireEvent.click(screen.getByRole("button", { name: "Test diagram" }));
    await screen.findByTestId(`chart-${record.mermaid}`);

    rerender(
      <RepositoryWorkspace
        repository="acme/demo"
        loading
        onRegenerate={vi.fn()}
        onCancel={vi.fn()}
        onRenderError={vi.fn()}
        state={{ status: "started", startedAt: 1 }}
        kinds={testKinds}
      />,
    );
    expect(screen.queryByTestId(`chart-${record.mermaid}`)).toBeNull();
    expect(screen.getByTestId("chart-map").closest("[hidden]")).toBeNull();
    // The list stays in place, but a run always shows the map.
    expect(
      screen.getByRole("button", { name: "Architecture map" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Test diagram" })).toBeDisabled();

    // The new map stays in view: nothing made from the old one comes back.
    rerender(
      <RepositoryWorkspace
        repository="acme/demo"
        loading={false}
        onRegenerate={vi.fn()}
        onCancel={vi.fn()}
        onRenderError={vi.fn()}
        state={{ status: "complete", startedAt: 1, diagram: "new map" }}
        kinds={testKinds}
      />,
    );
    act(() => completions.get("new map")?.());
    expect(
      screen.getByRole("heading", { level: 1, name: /Architecture map/ }),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Export" })).toBeEnabled();
    replies = [{ status: "ready", stale: true, record }];
    fireEvent.click(screen.getByRole("button", { name: "Test diagram" }));
    expect(
      await screen.findByText(/Made from an older architecture map/),
    ).toBeVisible();
  });

  it("marks a type built from an older map as stale", async () => {
    replies = [{ status: "ready", stale: true, record }];
    openKind();
    expect(
      await screen.findByText(/Made from an older architecture map/),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Make it again" }),
    ).toBeInTheDocument();
  });

  describe("requests that end late, stop or fail", () => {
    interface Call {
      path: string;
      kind?: string;
      username?: string;
      action: string;
      signal: AbortSignal;
      answer: (body: unknown, status?: number) => Promise<void>;
    }
    let calls: Call[];
    // Every request waits for its test to answer it, also once it is aborted:
    // an answer already on its way arrives all the same.
    const hold = () =>
      fetchMock.mockImplementation(
        (path: string, init?: RequestInit) =>
          new Promise<Response>((resolve) => {
            calls.push({
              path,
              ...(JSON.parse(String(init?.body)) as {
                kind?: string;
                action: string;
              }),
              signal: init!.signal!,
              answer: (body, status = 200) =>
                act(async () => {
                  resolve(Response.json(body, { status }));
                  await new Promise((done) => setTimeout(done));
                }),
            });
          }),
      );
    const kindCalls = () =>
      calls.filter(({ path }) => path === "/api/diagram-kind");
    const last = () => calls.at(-1)!;
    const made = (mermaid: string, stale = false, title = mermaid) => ({
      status: "ready",
      stale,
      record: {
        ...record,
        mermaid,
        parts: { a: { title, lines: ["Read."] } },
      },
    });
    const kinds = [
      { id: "aa", label: "Kind A", description: "About A." },
      { id: "bb", label: "Kind B", description: "About B." },
    ];
    const page = (repository = "acme/demo") => (
      <RepositoryWorkspace
        repository={repository}
        loading={false}
        onRegenerate={vi.fn()}
        onCancel={vi.fn()}
        onRenderError={vi.fn()}
        state={{ status: "complete", diagram: "map", explanation: "" }}
        kinds={kinds}
      />
    );
    const choose = (name: string) =>
      fireEvent.click(screen.getByRole("button", { name }));
    const open = () => {
      const view = render(page());
      act(() => completions.get("map")?.());
      choose("Kind A");
      return view;
    };
    beforeEach(() => {
      calls = [];
      hold();
    });
    afterEach(() => {
      fetchMock.mockReset();
    });

    it("shows only the type chosen last after A, B, A, whatever order the answers take", async () => {
      open();
      choose("Kind B");
      choose("Kind A");
      const [firstA, onlyB, secondA] = kindCalls();
      expect(kindCalls().map(({ kind }) => kind)).toEqual(["aa", "bb", "aa"]);
      expect(firstA!.signal.aborted && onlyB!.signal.aborted).toBe(true);

      await onlyB!.answer(made("late b"));
      await firstA!.answer(made("late a"));
      expect(screen.queryByTestId(/chart-late/)).toBeNull();
      expect(screen.getByRole("button", { name: "Export" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Details" })).toBeDisabled();

      await secondA!.answer(made("a"));
      expect(screen.getByTestId("chart-a")).toBeInTheDocument();
      act(() => completions.get("a")!());
      expect(screen.getByRole("button", { name: "Export" })).toBeEnabled();
      expect(screen.queryByTestId(/chart-late/)).toBeNull();
    });

    it("exports the diagram on the stage, and nothing while a type is pending", async () => {
      const svgOf = (chart: string) =>
        screen.getByTestId(`chart-${chart}`).querySelector("svg");
      const menu = () =>
        screen.queryByRole("group", { name: "Export diagram" });
      open();
      await last().answer(made("a"));
      act(() => completions.get("a")!());
      choose("Export");
      await act(async () => choose("Download PNG"));
      expect(exportPng.mock.lastCall![0]).toBe(svgOf("a"));

      // By keyboard nothing is pressed outside the menu, which closes all the same.
      exportPng.mockRejectedValueOnce(new Error("encode failed"));
      await act(async () => choose("Download PNG"));
      const asked = calls.length;
      choose("Kind B");
      expect(menu()).toBeNull();
      expect(screen.getByRole("button", { name: "Export" })).toBeDisabled();
      await last().answer({ error: "Please try again." }, 502);
      expect(screen.getByRole("button", { name: "Export" })).toBeDisabled();
      expect(calls).toHaveLength(asked + 1);

      choose("Architecture map");
      expect(menu()).toBeNull();
      choose("Export");
      expect(screen.queryByText(/Download failed/)).toBeNull();
      await act(async () => choose("Download PNG"));
      expect(exportPng.mock.lastCall![0]).toBe(svgOf("map"));
      await act(async () => choose("Copy Mermaid"));
      expect(writeText).toHaveBeenLastCalledWith(
        "%% Generated by https://gitdiagram.com/acme/demo\nmap",
      );
    });

    it("keeps Regenerate, which remakes the map, off until the chosen type is drawn", async () => {
      open();
      const regenerate = screen.getByRole("button", { name: "Regenerate" });
      expect(regenerate).toBeDisabled();
      expect(regenerate).toHaveAttribute(
        "title",
        "Open the architecture map to regenerate it.",
      );
      await last().answer({ status: "missing" });
      expect(regenerate).toBeDisabled();
      choose("Make the Kind A");
      expect(regenerate).toBeDisabled();
      await last().answer({ error: "Please try again." }, 502);
      expect(screen.getByText("Please try again.")).toBeVisible();
      expect(regenerate).toBeDisabled();

      choose("Architecture map");
      expect(regenerate).toBeEnabled();
      expect(regenerate).toHaveAttribute("title", "Regenerate");

      choose("Kind A");
      await last().answer(made("a"));
      expect(regenerate).toBeDisabled();
      act(() => completions.get("a")!());
      expect(regenerate).toBeEnabled();
      expect(regenerate).toHaveAttribute(
        "title",
        "Regenerate the architecture map",
      );
    });

    it("lets a failed map be made again when another type was chosen before", async () => {
      const onRegenerate = vi.fn();
      const page = (state: DiagramStreamState) => (
        <RepositoryWorkspace
          repository="acme/demo"
          loading={false}
          onRegenerate={onRegenerate}
          onCancel={vi.fn()}
          onRenderError={vi.fn()}
          state={state}
          kinds={testKinds}
        />
      );
      const map = {
        status: "complete",
        diagram: "map",
        explanation: "",
      } as const;
      const { rerender } = render(page(map));
      act(() => completions.get("map")!());
      choose("Test diagram");
      await last().answer({ error: "Please try again." }, 502);
      expect(screen.getByRole("button", { name: "Regenerate" })).toBeDisabled();

      rerender(page({ ...map, status: "error", error: "The map failed." }));
      const regenerate = screen.getByRole("button", { name: "Regenerate" });
      expect(regenerate).toBeEnabled();
      fireEvent.click(regenerate);
      expect(onRegenerate).toHaveBeenCalledTimes(1);
    });

    it("clears the drawing, its details and its export at once on a switch", async () => {
      open();
      await last().answer(made("a", false, "Part of A"));
      choose("Chart: Show details for Part of A");
      expect(screen.getByText("Part of A")).toBeVisible();
      choose("Kind B");
      expect(screen.queryByTestId("chart-a")).toBeNull();
      expect(screen.queryByText("Part of A")).toBeNull();
      expect(screen.getByRole("button", { name: "Export" })).toBeDisabled();
    });

    it("reads the types again for another repository and drops the answer for the first", async () => {
      const { rerender } = open();
      const first = last();
      rerender(page("acme/other"));
      const second = kindCalls().at(-1)!;
      expect(second).not.toBe(first);
      expect(second).toMatchObject({ kind: "aa", action: "read" });
      await first.answer(made("first repository"));
      expect(screen.queryByTestId("chart-first repository")).toBeNull();
    });

    it("never makes anything because a type was chosen", async () => {
      open();
      await last().answer({ status: "missing" });
      expect(
        screen.getByText("Not made for this repository yet."),
      ).toBeVisible();
      choose("Kind B");
      await last().answer({
        status: "unavailable",
        story: "missing",
        reason: "The map has no story yet.",
      });
      expect(screen.getByText("The map has no story yet.")).toBeVisible();
      choose("Architecture map");
      choose("Kind A");
      expect(calls.every(({ action }) => action === "read")).toBe(true);
    });

    it("says a saved copy could not be read, and reads it again rather than making one", async () => {
      open();
      await last().answer(
        { error: "The diagram is temporarily unavailable." },
        503,
      );
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Couldn’t open the Kind AThe diagram is temporarily unavailable.",
      );
      choose("Try again");
      expect(last().action).toBe("read");
      await last().answer(made("a"));
      expect(screen.getByTestId("chart-a")).toBeInTheDocument();
    });

    it("stops a run, ignores its late answer and can start another", async () => {
      open();
      await last().answer({ status: "missing" });
      screen.getByRole("button", { name: "Make the Kind A" }).focus();
      choose("Make the Kind A");
      const stopped = last();
      const stop = screen.getByRole("button", {
        name: "Stop making the Kind A",
      });
      expect(stop).toHaveFocus();
      fireEvent.click(stop);
      expect(stopped.signal.aborted).toBe(true);
      expect(screen.getByText("Stopped", { selector: "p" })).toBeVisible();
      expect(
        screen.getByRole("button", { name: "Make the Kind A" }),
      ).toHaveFocus();

      choose("Make the Kind A");
      await stopped.answer(made("late"));
      expect(screen.queryByTestId("chart-late")).toBeNull();
      expect(
        screen.getByRole("button", { name: "Stop making the Kind A" }),
      ).toBeVisible();
      screen.getByRole("button", { name: "Stop making the Kind A" }).focus();
      await last().answer(made("a"));
      expect(screen.getByTestId("chart-a")).toBeInTheDocument();
      expect(screen.getByRole("group", { name: "Kind A" })).toHaveFocus();
    });

    it("does not go on to the diagram when stopped while the story is written", async () => {
      open();
      await last().answer({
        status: "unavailable",
        story: "missing",
        reason: "The map has no story yet.",
      });
      choose("Make the story, then the Kind A");
      const story = last();
      expect(story).toMatchObject({ path: "/api/story", action: "generate" });
      expect(screen.getAllByText("Writing the story")[0]).toBeInTheDocument();
      choose("Stop making the Kind A");
      await story.answer({ status: "ready", story: {} });
      expect(last()).toBe(story);
      expect(
        screen.getByRole("button", { name: "Make the story, then the Kind A" }),
      ).toBeVisible();
    });

    it("repeats only the step that failed", async () => {
      open();
      await last().answer({
        status: "unavailable",
        story: "missing",
        reason: "The map has no story yet.",
      });
      choose("Make the story, then the Kind A");
      await last().answer({ status: "ready", story: {} });
      await last().answer({ error: "Please try again." }, 502);
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Couldn’t make the Kind APlease try again.",
      );
      choose("Try again");
      expect(last()).toMatchObject({
        path: "/api/diagram-kind",
        action: "generate",
      });
    });

    const exported = async () => {
      choose("Export");
      await act(async () => choose("Copy Mermaid"));
      choose("Export");
      return (writeText.mock.lastCall as unknown as [string])[0]
        .split("\n")
        .at(-1);
    };
    const remake = async () => {
      open();
      await last().answer(made("old", true));
      act(() => completions.get("old")!());
      choose("Make it again");
      expect(screen.getByTestId("chart-old").parentElement).toHaveAttribute(
        "data-diagram-visible",
        "true",
      );
      expect(screen.getByText(/older architecture map/)).toBeVisible();
      expect(screen.getByRole("button", { name: "Export" })).toBeEnabled();
    };

    it("keeps the previous drawing until its replacement is drawn", async () => {
      await remake();
      await last().answer(made("new"));
      expect(screen.getByTestId("chart-old").parentElement).toHaveAttribute(
        "data-diagram-visible",
        "true",
      );
      expect(screen.getByTestId("chart-new").parentElement).toHaveAttribute(
        "data-diagram-visible",
        "false",
      );
      expect(await exported()).toBe("old");
      act(() => completions.get("new")?.());
      expect(screen.queryByTestId("chart-old")).toBeNull();
      expect(screen.getByTestId("chart-new").parentElement).toHaveAttribute(
        "data-diagram-visible",
        "true",
      );
      expect(screen.queryByText(/older architecture map/)).toBeNull();
      expect(await exported()).toBe("new");
    });

    it.each([
      ["is stopped", () => Promise.resolve(choose("Stop making the Kind A"))],
      ["fails", () => last().answer({ error: "Please try again." }, 502)],
      [
        "has nothing to draw",
        () =>
          last().answer({ status: "unavailable", reason: "No files found." }),
      ],
      [
        "cannot be drawn",
        async () => {
          await last().answer(made("broken"));
          act(() => failures.get("broken")?.("Invalid graph"));
        },
      ],
    ])(
      "keeps the previous drawing, still marked as old, when a remake %s",
      async (_name, end) => {
        await remake();
        await end();
        expect(screen.getByTestId("chart-old").parentElement).toHaveAttribute(
          "data-diagram-visible",
          "true",
        );
        expect(screen.queryByTestId("chart-broken")).toBeNull();
        expect(screen.getByText(/older architecture map/)).toBeVisible();
        expect(screen.queryByRole("button", { name: /^Stop/ })).toBeNull();
        expect(await exported()).toBe("old");
      },
    );
  });
});
