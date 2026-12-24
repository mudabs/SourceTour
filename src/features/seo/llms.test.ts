import { describe, expect, it } from "vitest";
import { llmsText } from "./llms";

describe("llms.txt", () => {
  it("follows the llmstxt.org shape: title, summary, then link sections", () => {
    const text = llmsText({ videos: true });
    const lines = text.split("\n");

    expect(lines[0]).toBe("# SourceTour");
    expect(lines[2]!.startsWith("> ")).toBe(true);
    expect(text).toContain(
      "For https://github.com/{owner}/{repo}, open https://gitdiagram.com/{owner}/{repo}.",
    );
    for (const heading of [
      "## For agents",
      "## Docs",
      "## Examples",
      "## Optional",
    ])
      expect(lines).toContain(heading);
    // Every list item in a section is a Markdown link.
    const items = lines.filter((line) => line.startsWith("- "));
    expect(items.length).toBeGreaterThan(8);
    for (const item of items) expect(item).toMatch(/^- \[[^\]]+\]\(https:\/\//);
  });

  it("names the agent surfaces: the Markdown twin and MCP", () => {
    const text = llmsText({ videos: false });
    expect(text).toContain("https://gitdiagram.com/{owner}/{repo}.md");
    expect(text).toContain("Accept: text/markdown");
    expect(text).toContain("https://gitdiagram.com/mcp");
    expect(text).not.toContain("/videos");
  });
});
