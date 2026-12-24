import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { RepositoryStory } from "./repository-story";

const story = {
  summary: "A shop.",
  ref: "main",
  steps: [],
  parts: { basket: { text: "Keeps items.", grounded: true, evidence: [] } },
};
let layer: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal("fetch", async () => Response.json({ status: "ready", story }));
  Element.prototype.scrollIntoView = vi.fn();
  layer = document.createElement("div");
  layer.innerHTML =
    '<svg><g class="node" id="x-flowchart-node_basket-1"><text>Basket</text></g></svg>';
  document.body.append(layer);
});
afterEach(() => {
  cleanup();
  layer.remove();
  vi.unstubAllGlobals();
});

const view = (open: boolean, onOpen: () => void) => (
  <RepositoryStory
    repository="acme/demo"
    getSvg={() => layer.querySelector("svg")}
    enabled
    open={open}
    onOpen={onOpen}
  />
);
const node = () => layer.querySelector(".node")!;

it("explains a clicked part, and marks it only while the panel is open", async () => {
  const onOpen = vi.fn();
  const { rerender } = render(view(false, onOpen));
  await screen.findByText("A shop.");
  // Clicks count once the effect after the story's first render has run.
  await waitFor(() => {
    fireEvent.click(node());
    expect(onOpen).toHaveBeenCalled();
  });
  expect(onOpen).toHaveBeenCalledOnce();
  expect(node()).not.toHaveClass("rd-story-focus");
  rerender(view(true, onOpen));
  expect(screen.getByRole("dialog", { name: "About Basket" })).toBeVisible();
  expect(node()).toHaveClass("rd-story-focus");
  rerender(view(false, onOpen));
  expect(node()).not.toHaveClass("rd-story-focus");
});

it("does not take the end of a drag for a click", async () => {
  const onOpen = vi.fn();
  render(view(false, onOpen));
  await screen.findByText("A shop.");
  // What the viewer does with the click that ends a drag.
  layer.addEventListener("click", (event) => event.stopPropagation(), true);
  fireEvent.click(node());
  expect(onOpen).not.toHaveBeenCalled();
});
