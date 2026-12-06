import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Footer } from "~/components/footer";
import { GITHUB_REPO_URL } from "~/lib/site";

afterEach(cleanup);

describe("Footer", () => {
  it("links to the repository's GitHub Discussions as the community forum", () => {
    render(<Footer />);
    expect(screen.getByRole("link", { name: "Community" })).toHaveAttribute(
      "href",
      `${GITHUB_REPO_URL}/discussions`,
    );
  });

  it("keeps the self-host link", () => {
    render(<Footer />);
    expect(screen.getByRole("link", { name: "Self-host" })).toHaveAttribute(
      "href",
      "/self-host",
    );
  });
});
