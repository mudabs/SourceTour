import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { use, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import MainCard from "~/components/main-card";
import { recordRecentDiagram } from "~/features/recent/recent-diagrams";

const { capture } = vi.hoisted(() => ({ capture: vi.fn() }));
vi.mock("~/lib/analytics-client", () => ({ captureAnalyticsEvent: capture }));

const push = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push,
  }),
  usePathname: () => "/",
}));

describe("MainCard", () => {
  beforeEach(() => {
    push.mockReset();
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
    capture.mockReset();
  });

  it("accepts owner/repo shorthand input", () => {
    render(<MainCard />);

    const input = screen.getByRole("textbox", {
      name: "GitHub repository",
    });
    fireEvent.change(input, {
      target: { value: "facebook/react" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Open" }));

    expect(push).toHaveBeenCalledWith("/facebook/react");
    expect(
      screen.queryByText(
        "Please enter a valid GitHub repository URL or owner/repo",
      ),
    ).not.toBeInTheDocument();
  });

  it("associates invalid input feedback with the repository field", () => {
    render(<MainCard />);

    const input = screen.getByRole("textbox", {
      name: "GitHub repository",
    });
    fireEvent.change(input, { target: { value: "not-a-repository" } });
    fireEvent.click(screen.getByRole("button", { name: "Open" }));

    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAccessibleDescription(
      "Please enter a valid GitHub repository URL or owner/repo",
    );
  });

  it("explains an empty box on the page", () => {
    render(<MainCard />);

    const input = screen.getByRole("textbox", { name: "GitHub repository" });
    fireEvent.click(screen.getByRole("button", { name: "Open" }));

    expect(input).toHaveAccessibleDescription(
      "Enter a GitHub repository, such as owner/repo or its URL",
    );
    expect(push).not.toHaveBeenCalled();
  });

  it.each(["https://gitlab.com/acme/demo", "acme", "acme/de%6Do"])(
    "keeps %s for editing and drops the error once it changes",
    (value) => {
      render(<MainCard />);

      const input = screen.getByRole("textbox", { name: "GitHub repository" });
      fireEvent.change(input, { target: { value } });
      fireEvent.submit(input.closest("form")!);

      expect(screen.getByRole("alert")).toBeVisible();
      expect(input).toHaveValue(value);
      expect(push).not.toHaveBeenCalled();

      fireEvent.change(input, { target: { value: "acme/demo" } });
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(input).toHaveAttribute("aria-invalid", "false");
    },
  );

  it.each([
    "vercel/next.js",
    "vercel/next.js/",
    "https://github.com/vercel/next.js/",
    "https://github.com/vercel/next.js/tree/canary/docs?plain=1#top",
  ])("opens %s only when submitted", (value) => {
    render(<MainCard />);

    const input = screen.getByRole("textbox", { name: "GitHub repository" });
    fireEvent.change(input, { target: { value } });
    expect(push).not.toHaveBeenCalled();

    fireEvent.submit(input.closest("form")!);
    expect(push).toHaveBeenCalledExactlyOnceWith("/vercel/next.js");
  });

  it("ignores a second submit while the repository opens", () => {
    // The next page never arrives, so the navigation stays pending.
    const nextPage = new Promise<null>(() => undefined);
    function NextPage() {
      return use(nextPage);
    }
    function App() {
      const [opened, setOpened] = useState(false);
      push.mockImplementation(() => setOpened(true));
      return (
        <>
          <MainCard />
          {opened && <NextPage />}
        </>
      );
    }
    render(<App />);

    const input = screen.getByRole("textbox", { name: "GitHub repository" });
    fireEvent.change(input, { target: { value: "acme/demo" } });
    fireEvent.submit(input.closest("form")!);
    fireEvent.submit(input.closest("form")!);

    expect(push).toHaveBeenCalledOnce();
  });

  it.each([{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }])(
    "leaves an example click with %o to the browser",
    (modifier) => {
      render(<MainCard />);

      const notPrevented = fireEvent.click(
        screen.getByRole("link", { name: "Ollama" }),
        modifier,
      );

      expect(notPrevented).toBe(true);
      expect(push).not.toHaveBeenCalled();
    },
  );

  it("lets example repositories navigate without submitting the required input", () => {
    render(<MainCard />);

    // A real link (search engines follow it), not a submit button.
    const exampleButton = screen.getByRole("link", { name: "Ollama" });
    expect(exampleButton).toHaveAttribute("href", "/ollama/ollama");

    fireEvent.click(exampleButton);

    expect(push).toHaveBeenCalledWith("/ollama/ollama");
    expect(
      screen.queryByText(
        "Please enter a valid GitHub repository URL or owner/repo",
      ),
    ).not.toBeInTheDocument();
  });

  it("shows no recent row to a first-time visitor", () => {
    render(<MainCard />);
    expect(screen.queryByText("Recent")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Clear recent diagrams" }),
    ).not.toBeInTheDocument();
  });

  it("offers recent public diagrams, newest first, and can forget them", () => {
    recordRecentDiagram({ owner: "acme", repo: "older" });
    recordRecentDiagram({ owner: "facebook", repo: "react" });
    render(<MainCard />);

    const chips = screen
      .getAllByRole("button")
      .filter((button) => button.title.includes("/"));
    expect(chips.map((chip) => chip.title)).toEqual([
      "facebook/react",
      "acme/older",
    ]);

    fireEvent.click(screen.getByRole("button", { name: "facebook/react" }));
    expect(push).toHaveBeenCalledWith("/facebook/react");
    expect(capture).toHaveBeenCalledWith("recent_diagram_clicked", {
      repository: "facebook/react",
      position: 0,
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Clear recent diagrams" }),
    );
    expect(screen.queryByText("Recent")).not.toBeInTheDocument();
  });
});
