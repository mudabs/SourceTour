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
  steps: [{ title: "Fill", text: "", nodeIds: ["basket"], evidence: [] }],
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

const view = (open: boolean, onParts: (parts: unknown) => void) => (
  <RepositoryStory
    repository="acme/demo"
    getSvg={() => layer.querySelector("svg")}
    enabled
    open={open}
    onParts={onParts}
  />
);
const node = () => layer.querySelector(".node")!;

it("hands over what it says about each part, until it is gone", async () => {
  const onParts = vi.fn();
  const { unmount } = render(view(false, onParts));
  await screen.findByText("A shop.");
  await waitFor(() => expect(onParts).toHaveBeenLastCalledWith(story.parts));
  unmount();
  expect(onParts).toHaveBeenLastCalledWith(null);
});

it("marks the parts of a step only while the panel is open", async () => {
  const { rerender } = render(view(true, vi.fn()));
  fireEvent.click(await screen.findByRole("button", { name: /Start/ }));
  expect(node()).toHaveClass("rd-story-focus");
  rerender(view(false, vi.fn()));
  expect(node()).not.toHaveClass("rd-story-focus");
});
