import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { GenerationActivity } from "./generation-activity";

afterEach(cleanup);

it("shows the saved explanation rather than its HTML heading and keeps markup inert", () => {
  render(
    <GenerationActivity
      state={{
        status: "complete",
        explanation:
          '<h2>Purpose and workflow</h2>\n<p>The <b>Player</b> opens the mobile game and submits guesses to the controller.</p>\n<h3>Entry point</h3>\n<ul><li>See <code>app/Home.tsx</code> for setup.</li></ul>\n<img src=x onerror="alert(1)">\n<script>alert(1)</script>',
      }}
    />,
  );
  expect(
    screen.getByText(
      "The Player opens the mobile game and submits guesses to the controller.",
    ),
  ).toBeVisible();
  expect(
    screen.queryByText("<h2>Purpose and workflow</h2>"),
  ).not.toBeInTheDocument();
  fireEvent.click(
    screen.getByRole("button", { name: "Architecture overview" }),
  );
  expect(screen.getByText("Purpose and workflow")).toBeVisible();
  expect(screen.getByText("app/Home.tsx").tagName).toBe("CODE");
  expect(document.querySelector("script, img")).toBeNull();
});

it("reports each step of a run only once it has happened", () => {
  const graph = {
    groups: [],
    nodes: [
      {
        id: "a",
        label: "API",
        type: "module",
        description: null,
        groupId: null,
        path: "src/api.ts",
        shape: "box" as const,
      },
    ],
    edges: [],
  };
  const { rerender } = render(
    <GenerationActivity
      repository="acme/demo"
      state={{ status: "started", sourceFileCount: 1 }}
    />,
  );
  expect(screen.getByText("1 source file read")).toBeVisible();
  expect(screen.queryByText("Architecture analyzed")).toBeNull();
  rerender(
    <GenerationActivity
      repository="acme/demo"
      state={{
        status: "diagram_compiling",
        sourceFileCount: 1,
        explanation: "An API.",
        graph,
      }}
    />,
  );
  expect(screen.getByText("Architecture analyzed")).toBeVisible();
  expect(screen.getByText("1 components · 0 connections")).toBeVisible();
});
