import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { RepositoryStory } from "./repository-story";

const story = {
  summary: "A shop.",
  ref: "main",
  steps: [{ title: "Fill", text: "", nodeIds: ["basket"], evidence: [] }],
  parts: { basket: { text: "Keeps items.", grounded: true, evidence: [] } },
};
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const show = (answers: Response[]) => {
  const fetchMock = vi.fn(async () => answers.shift()!);
  vi.stubGlobal("fetch", fetchMock);
  const handlers = { onStory: vi.fn(), onTour: vi.fn() };
  const view = render(
    <RepositoryStory repository="acme/demo" enabled {...handlers} />,
  );
  return { ...view, ...handlers, fetchMock };
};

it("hands over the story until it is gone, and starts its tour", async () => {
  const { onStory, onTour, unmount } = show([
    Response.json({ status: "ready", story }),
  ]);
  await screen.findByText("A shop.");
  await waitFor(() => expect(onStory).toHaveBeenLastCalledWith(story));
  fireEvent.click(screen.getByRole("button", { name: "Start the tour" }));
  expect(onTour).toHaveBeenCalledOnce();
  unmount();
  expect(onStory).toHaveBeenLastCalledWith(null);
});

it("says what went wrong and can be asked again", async () => {
  const { onStory, fetchMock } = show([
    Response.json({ status: "missing" }),
    Response.json({ error: "Too many requests." }, { status: 429 }),
    Response.json({ status: "ready", story }),
  ]);
  const ask = await screen.findByRole("button", { name: "Tell me the story" });
  fireEvent.click(ask);
  expect(await screen.findByText("Too many requests.")).toBeVisible();
  expect(onStory).toHaveBeenLastCalledWith(null);
  fireEvent.click(screen.getByRole("button", { name: "Tell me the story" }));
  await waitFor(() => expect(onStory).toHaveBeenLastCalledWith(story));
  expect(fetchMock).toHaveBeenCalledTimes(3);
});
