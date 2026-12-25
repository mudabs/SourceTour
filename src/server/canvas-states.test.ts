import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { settingNames, STATES } from "../../scripts/canvas-states/capture";
import {
  answer,
  FAILING_REPO,
  HELD,
  PRIVATE_REPO,
  PUBLIC_REPO,
} from "../../scripts/canvas-states/fixtures";

const ask = (route: string, body?: object) =>
  answer(
    new URL(route, "http://localhost:3210"),
    body && JSON.stringify(body),
  ) as { status: number; body: never } | null;
const about = (repository: string, rest: object = {}) => {
  const [username, repo] = repository.split("/");
  return { username, repo, ...rest };
};
const kind = (id: string) =>
  ask("/api/diagram-kind", about(PUBLIC_REPO, { kind: id, action: "read" }))!
    .body as {
    status: string;
    stale?: boolean;
    record?: { mermaid: string; parts: Record<string, unknown> };
  };

describe("Canvas comparison states", () => {
  it("has an answer for each kind of record", () => {
    for (const [repository, visibility] of [
      [PUBLIC_REPO, "public"],
      [PRIVATE_REPO, "private"],
    ] as const)
      expect(ask("/api/diagram-state", about(repository))!.body).toMatchObject({
        visibility,
        diagram: expect.stringContaining("flowchart TD"),
      });
    expect(ask("/api/generate/stream", about(FAILING_REPO))!.status).toBe(500);
    expect(kind("imports")).toMatchObject({ status: "ready", stale: true });
    expect(kind("erd").status).toBe("unavailable");
    expect(Object.keys(kind("class").record!.parts)).toHaveLength(20);
    expect(Object.keys(kind("sequence").record!.parts)).toHaveLength(4);
  });

  it("explains only parts that are in the map, but for one step on purpose", () => {
    const { diagram } = ask("/api/diagram-state", about(PUBLIC_REPO))!.body as {
      diagram: string;
    };
    const { story } = ask("/api/story", about(PUBLIC_REPO, { action: "read" }))!
      .body as {
      story: { steps: { nodeIds: string[] }[]; parts: Record<string, unknown> };
    };
    const missing = [
      ...story.steps.flatMap((step) => step.nodeIds),
      ...Object.keys(story.parts),
    ].filter((id) => !diagram.includes(`node_${id}`));
    expect(missing).toEqual(["robot"]);
  });

  it("refuses to generate, to store keys, and anything it does not know", () => {
    for (const [route, body] of [
      ["/api/generate/stream", about(PUBLIC_REPO)],
      ["/api/story", about(PRIVATE_REPO, { action: "generate" })],
      ["/api/diagram-kind", about(PUBLIC_REPO, { action: "generate" })],
      ["/api/diagram-state", about("ollama/ollama")],
      ["/api/credentials", { action: "set", credential: "github_pat" }],
      ["/api/browse-index", {}],
    ] as const)
      expect(ask(route, body)).toBeNull();
  });

  it("leaves a run that a state starts unanswered, or fails it", () => {
    const make = (id: string) =>
      ask(
        "/api/diagram-kind",
        about(PUBLIC_REPO, { kind: id, action: "generate" }),
      );
    expect(ask("/api/story", about(PUBLIC_REPO, { action: "generate" }))).toBe(
      HELD,
    );
    expect(make("activity")).toBe(HELD);
    expect(make("deployment")!.status).toBe(502);
    expect(make("class")).toBeNull();
  });

  it("never finds the private sample where public diagrams are looked up", () => {
    const [username, repo] = PRIVATE_REPO.split("/");
    expect(
      ask(`/api/diagram-preview?username=${username}&repo=${repo}`)!.status,
    ).toBe(404);
  });

  it("blanks every setting in the env files, commented-out ones too", () => {
    expect(
      settingNames(["A_KEY=x\n# B_KEY=\nexport C_KEY=y\n# a note", "A_KEY=z"]),
    ).toEqual(["A_KEY", "B_KEY", "C_KEY"]);
  });

  it("describes every state in the recipe", () => {
    const recipe = readFileSync("docs/canvas-comparison.md", "utf8");
    for (const { name, size, frame } of STATES)
      expect(recipe).toMatch(
        new RegExp(
          `\\| \`${name}\` +\\| ${size.join(" × ")} +\\| \\w+ +\\| ${frame ? `\`${frame}\`` : "None"} +\\|`,
        ),
      );
  });

  it("is not imported by the app", () => {
    const importers = readdirSync("src", { recursive: true, encoding: "utf8" })
      .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))
      .filter((file) =>
        readFileSync(path.join("src", file), "utf8").includes("canvas-states"),
      );
    expect(importers).toEqual([]);
  });
});
