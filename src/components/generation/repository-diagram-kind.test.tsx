import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DiagramKindResponse } from "~/features/diagram/kinds";
import { RepositoryWorkspace } from "./repository-workspace";

const completions = new Map<string, () => void>();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("next/dynamic", () => ({
  default:
    () =>
    (props: {
      chart: string;
      onRenderComplete?: () => void;
      selectable?: ReadonlyMap<string, string>;
      onSelect?: (id: string) => void;
    }) => {
      if (props.onRenderComplete)
        completions.set(props.chart, props.onRenderComplete);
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
    await waitFor(() => expect(exportButton).toBeEnabled());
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

  it("lists a type's parts with what was read and the files they come from", async () => {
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
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    openKind();
    fireEvent.click(
      await screen.findByRole("button", { name: "Make the Test diagram" }),
    );
    await screen.findByTestId(/chart-erDiagram/);
    const toggle = screen.getByRole("button", { name: "Details" });
    await waitFor(() => expect(toggle).toBeEnabled());
    fireEvent.click(toggle);
    const details = screen.getByRole("region", { name: "Details" });
    const user = screen.getByRole("button", { name: "User" });
    expect(user).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("id: String (PK)")).toBeNull();

    fireEvent.click(user);
    expect(user).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("id: String (PK)")).toBeVisible();
    expect(
      screen.getByRole("link", { name: "prisma/schema.prisma" }),
    ).toHaveAttribute(
      "href",
      "https://github.com/acme/demo/blob/main/prisma/schema.prisma",
    );

    // Selecting another element in the diagram opens it in the list instead,
    // scrolled into view, also when the panel was closed.
    fireEvent.click(screen.getByRole("button", { name: "Close panel" }));
    expect(details).not.toBeVisible();
    expect(toggle).toHaveFocus();
    fireEvent.click(
      screen.getByRole("button", { name: "Chart: Show details for Post" }),
    );
    expect(screen.getByRole("button", { name: "Post" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(user).toHaveAttribute("aria-expanded", "false");
    expect(details).toContainElement(screen.getByText("Fields (0):"));
    expect(scrollIntoView).toHaveBeenCalledWith({ block: "nearest" });
  });

  it("says parts are selected in the list only, for a type whose parts are not in the drawing", async () => {
    testKinds[0] = {
      ...testKinds[0]!,
      partsLabel: "Messages",
      partsInDiagram: false,
    } as never;
    replies = [
      {
        status: "ready",
        stale: false,
        record: {
          ...record,
          parts: { m1: { title: "1. A → B: call", lines: ["Cites a.ts."] } },
        },
      },
    ];
    try {
      openKind();
      expect(
        await screen.findByText(/below to see what was read/),
      ).toHaveTextContent(/^Select one below to see what was read/);
    } finally {
      testKinds[0] = {
        id: "test",
        label: "Test diagram",
        description: "What the test diagram shows.",
      };
    }
  });

  it("shows no parts list for a type without parts", async () => {
    replies = [{ status: "ready", stale: false, record }];
    openKind();
    await screen.findByTestId(`chart-${record.mermaid}`);
    fireEvent.click(screen.getByRole("button", { name: "Details" }));
    expect(screen.queryByRole("region", { name: "Details" })).toBeNull();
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
    ).toHaveTextContent("No schema files were found.");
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
});
