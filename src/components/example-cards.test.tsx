import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";

import { ExampleCards } from "~/components/example-cards";
import { readViewLink } from "~/features/diagram/view-link";

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

it("links each example to a view the repository page can open", () => {
  render(<ExampleCards />);

  const opened = screen.getAllByRole("link").map((link) => {
    window.history.replaceState(null, "", link.getAttribute("href"));
    return [link.textContent, window.location.pathname, readViewLink()];
  });

  expect(opened).toEqual([
    ["Architecture · OllamaSystem overview", "/ollama/ollama", "map"],
    ["Guided tour · OllamaTrace a request", "/ollama/ollama", "tour"],
    ["Class diagram · ProctorExam types", "/mudabs/proctor", "class"],
  ]);
});
