import { afterEach, describe, expect, it, vi } from "vitest";
import { runSmoke } from "../../scripts/release-smoke";

const SITE = "https://site.test";
const SHA = "a".repeat(40);
const FILE = `https://github.com/ollama/ollama/blob/${"b".repeat(40)}/server/routes.go`;
const API = "https://api.github.com/repos/mudabs/SourceTour";
const RUNS = `${API}/actions/runs?head_sha=${SHA}&event=push&branch=main`;
const run = (over = {}) => ({
  workflow_runs: [
    {
      name: "CI",
      head_sha: SHA,
      status: "completed",
      conclusion: "success",
      html_url: "https://github.com/run/1",
      ...over,
    },
  ],
});
const vercel = (state: string) => ({
  statuses: [
    {
      context: "Vercel",
      state,
      target_url: "https://vercel.com/team/app/Dep1",
    },
  ],
});
const markdown = (diagram: string, link = FILE) =>
  `# ollama/ollama architecture\n\n\`\`\`mermaid\n${diagram}\`\`\`\n\n- [routes.go](${link})\n`;

type Reply = [status: number, body: unknown];

const good: Record<string, Reply> = {
  [`${API}/commits/main`]: [200, { sha: SHA }],
  [RUNS]: [200, run()],
  [`${API}/commits/${SHA}/status`]: [200, vercel("success")],
  [`${SITE}/api/healthz`]: [200, { ok: true }],
  [`${SITE}/ollama/ollama`]: [200, `<main><a href="${FILE}">routes</a></main>`],
  [FILE]: [200, "file"],
  [`${SITE}/ollama/ollama/llms.txt`]: [200, markdown("flowchart TD\nA-->B\n")],
};

async function failed(over: Record<string, Reply> = {}) {
  const replies = { ...good, ...over };
  const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
    const reply = replies[url];
    if (!reply) throw new Error(`Unexpected request: ${url}`);
    const [status, body] = reply;
    return new Response(
      typeof body === "string" ? body : JSON.stringify(body),
      { status },
    );
  });
  vi.stubGlobal("fetch", fetchMock);
  const checks = await runSmoke(SITE, SHA);
  expect(checks).toHaveLength(7);
  // It must never change anything on the live site.
  for (const [, init] of fetchMock.mock.calls)
    expect(init?.method ?? "GET").toBe("GET");
  return checks.filter(({ ok }) => !ok).map(({ name }) => name);
}

afterEach(() => vi.unstubAllGlobals());

describe("release smoke test", () => {
  it("passes a ready deployment of the newest commit", async () => {
    expect(await failed()).toEqual([]);
  });

  it("records the deployment id without the account's name", async () => {
    await failed();
    const checks = await runSmoke(SITE, SHA);
    expect(
      checks.find(({ name }) => name === "Vercel deployment")?.detail,
    ).toBe("success, id Dep1");
  });

  it.each<[string, Record<string, Reply>, string[]]>([
    [
      "another commit is newest",
      { [`${API}/commits/main`]: [200, { sha: "c".repeat(40) }] },
      ["Newest commit on main"],
    ],
    [
      "CI is still running",
      { [RUNS]: [200, run({ status: "in_progress", conclusion: null })] },
      ["CI on main"],
    ],
    [
      "CI only ran for another commit",
      { [RUNS]: [200, run({ head_sha: "c".repeat(40) })] },
      ["CI on main"],
    ],
    [
      "Vercel failed",
      { [`${API}/commits/${SHA}/status`]: [200, vercel("failure")] },
      ["Vercel deployment"],
    ],
    [
      "Vercel never deployed the commit",
      { [`${API}/commits/${SHA}/status`]: [200, { statuses: [] }] },
      ["Vercel deployment"],
    ],
    [
      "GitHub refuses to answer",
      { [RUNS]: [403, "rate limited"] },
      ["CI on main"],
    ],
    [
      "a dependency is down",
      { [`${SITE}/api/healthz`]: [503, { ok: false }] },
      ["Readiness"],
    ],
    [
      "readiness says no with status 200",
      { [`${SITE}/api/healthz`]: [200, { ok: false }] },
      ["Readiness"],
    ],
    [
      "readiness is not the app's answer",
      { [`${SITE}/api/healthz`]: [200, "<html>"] },
      ["Readiness"],
    ],
    ["the source file is gone", { [FILE]: [404, ""] }, ["Source file link"]],
    [
      "the Markdown has no map",
      { [`${SITE}/ollama/ollama/llms.txt`]: [404, "# ollama/ollama "] },
      ["Markdown of ollama/ollama"],
    ],
    [
      "the Mermaid block is empty",
      {
        [`${SITE}/ollama/ollama/llms.txt`]: [200, markdown("flowchart TD\n")],
      },
      ["Markdown of ollama/ollama"],
    ],
    [
      "the Markdown links to no source",
      {
        [`${SITE}/ollama/ollama/llms.txt`]: [
          200,
          markdown("flowchart TD\nA-->B\n", "https://example.com"),
        ],
      },
      ["Markdown of ollama/ollama"],
    ],
  ])("fails when %s", async (_, over, names) => {
    expect(await failed(over)).toEqual(names);
  });

  it("fails on the page of a repository without a stored map, which also answers 200", async () => {
    const page = `<meta name="robots" content="noindex, follow"/><a href="${FILE}">x</a>`;
    expect(await failed({ [`${SITE}/ollama/ollama`]: [200, page] })).toEqual([
      "Map page of ollama/ollama",
    ]);
    expect(
      await failed({ [`${SITE}/ollama/ollama`]: [200, "<main></main>"] }),
    ).toEqual(["Map page of ollama/ollama", "Source file link"]);
  });
});
