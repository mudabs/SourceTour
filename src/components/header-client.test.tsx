import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { HeaderClient } from "~/components/header-client";
import { GITHUB_REPO_URL } from "~/lib/site";

const route = vi.hoisted(() => ({
  pathname: "/",
  params: {} as { username?: string; repo?: string },
  videos: false,
}));

vi.mock("next/navigation", () => ({
  usePathname: () => route.pathname,
  useParams: () => route.params,
}));
vi.mock("~/lib/video-flag", () => ({
  get VIDEOS_ENABLED() {
    return route.videos;
  },
}));
vi.mock("~/lib/analytics-client", () => ({ captureAnalyticsEvent: vi.fn() }));
vi.mock("./api-key-dialog", () => ({
  ApiKeyDialog: () => <div role="dialog" aria-label="API key" />,
}));
vi.mock("./private-repos-dialog", () => ({
  PrivateReposDialog: (props: { returnTo: string; connectError?: string }) => (
    <div role="dialog" aria-label="Private repos">
      {props.returnTo} {props.connectError}
    </div>
  ),
}));

const stars = Promise.resolve(15);
const hidePopover = vi.fn();
const menuItem = (role: "link" | "button", name: string) =>
  screen.getByRole(role, { name, hidden: true });

function openRepository(username: string, repo: string) {
  route.params = { username, repo };
  route.pathname = `/${username}/${repo}`;
}

beforeEach(() => {
  route.pathname = "/";
  route.params = {};
  route.videos = false;
  hidePopover.mockReset();
  // jsdom has no popovers.
  HTMLElement.prototype.hidePopover = hidePopover;
});
afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

describe("HeaderClient", () => {
  it.each([
    ["the site", () => undefined],
    ["a repository", () => openRepository("acme", "widgets")],
  ])("serves every destination in the HTML of %s", (_name, open) => {
    route.videos = true;
    open();
    const page = document.createElement("div");
    page.innerHTML = renderToString(<HeaderClient starCount={stars} />);
    const links = [...page.querySelectorAll("a")].map((a) =>
      a.getAttribute("href"),
    );
    expect(links).toEqual(
      expect.arrayContaining([
        "/",
        "/browse",
        "/videos",
        "/self-host",
        GITHUB_REPO_URL,
        `${GITHUB_REPO_URL}/discussions`,
      ]),
    );
    expect(page.querySelectorAll("header")).toHaveLength(1);
    // Every menu button names a menu that is there.
    for (const button of page.querySelectorAll("[popovertarget]")) {
      const id = button.getAttribute("popovertarget")!;
      expect(page.querySelector(`#${id}[popover]`)).not.toBeNull();
    }
  });

  it("has no video entry when videos are off", () => {
    render(<HeaderClient starCount={stars} />);
    expect(document.querySelector('a[href="/videos"]')).toBeNull();
  });

  it("names the repository in full and links to it on GitHub", () => {
    openRepository("a-long-organisation", "a-rather-long-repository");
    render(<HeaderClient starCount={stars} />);
    expect(
      screen.getByRole("button", {
        name: "a-long-organisation/a-rather-long-repository, repository details",
      }),
    ).toBeInTheDocument();
    expect(menuItem("link", "Open on GitHub")).toHaveAttribute(
      "href",
      "https://github.com/a-long-organisation/a-rather-long-repository",
    );
    expect(
      screen.getByRole("link", { name: "SourceTour home" }),
    ).toHaveAttribute("href", "/");
  });

  it("does not present a copied example address as a repository", () => {
    openRepository("user", "repo");
    render(<HeaderClient starCount={stars} />);
    expect(document.querySelector("#repository-menu")).toBeNull();
  });

  it("closes the menu when an item opens a dialog", async () => {
    render(<HeaderClient starCount={stars} />);
    fireEvent.click(menuItem("button", "API Key"));
    expect(hidePopover).toHaveBeenCalledOnce();
    expect(
      await screen.findByRole("dialog", { name: "API key" }),
    ).toBeInTheDocument();
  });

  it("starts a sign-in that comes back to the repository page", async () => {
    openRepository("acme", "widgets");
    render(<HeaderClient starCount={stars} />);
    fireEvent.click(menuItem("button", "Private Repos"));
    expect(
      await screen.findByRole("dialog", { name: "Private repos" }),
    ).toHaveTextContent("/acme/widgets");
  });

  it.each([
    ["with the reason after a GitHub sign-in that failed", "denied", "denied"],
    ["after a GitHub sign-in that worked", "connected", ""],
  ])("reopens the dialog %s", async (_name, result, reason) => {
    route.pathname = "/browse";
    window.history.replaceState(
      null,
      "",
      `/browse?q=react&github=${result}&github_from=menu`,
    );
    render(<HeaderClient starCount={stars} />);
    expect(
      await screen.findByRole("dialog", { name: "Private repos" }),
    ).toHaveTextContent(`/browse ${reason}`.trim());
    expect(window.location.search).toBe("?q=react");
  });
});
