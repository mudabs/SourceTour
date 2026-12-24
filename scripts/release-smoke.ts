#!/usr/bin/env bun
// Checks one release candidate: that CI and Vercel succeeded for the commit, and what an anonymous visitor gets
// from the deployed app.
//
//   bun run release:smoke https://sourcetour.vercel.app <full commit SHA>
//
// It only sends GET requests and reads one stored map, so it uses no model quota and changes nothing. It prints rows
// for the release record (docs/release-checklist.md) and exits 1 when a check fails. It cannot see which commit an
// address serves after a manual promotion or rollback, or whether the map draws: the checklist has both as steps.

const APP = "mudabs/SourceTour";
/** A public map that is already stored. Opening a repository without one could start a generation. */
const SAMPLE = "ollama/ollama";
const SAMPLE_FILE = new RegExp(
  String.raw`https://github\.com/${SAMPLE}/blob/[0-9a-f]{40}/[^\s"'<>)\\]+`,
);

export interface SmokeCheck {
  name: string;
  ok: boolean;
  detail: string;
}

interface Answer {
  status: number;
  text: string;
}

async function get(url: string): Promise<Answer> {
  const response = await fetch(url, {
    headers: { "User-Agent": "release-smoke" },
    signal: AbortSignal.timeout(30_000),
  });
  return { status: response.status, text: await response.text() };
}

async function github<T>(path: string): Promise<T> {
  const { status, text } = await get(
    `https://api.github.com/repos/${APP}/${path}`,
  );
  if (status !== 200) throw new Error(`GitHub answered ${status}`);
  return JSON.parse(text) as T;
}

/** Runs every check, also after one fails, so that the record shows them all. */
export async function runSmoke(
  origin: string,
  sha: string,
): Promise<SmokeCheck[]> {
  const checks: SmokeCheck[] = [];
  const check = async (
    name: string,
    run: () => Promise<Omit<SmokeCheck, "name">>,
  ) => {
    try {
      checks.push({ name, ...(await run()) });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      checks.push({ name, ok: false, detail });
    }
  };

  await check("Newest commit on main", async () => {
    const head = await github<{ sha: string }>("commits/main");
    return { ok: head.sha === sha, detail: `main is at ${head.sha}` };
  });

  await check("CI on main", async () => {
    const { workflow_runs: runs } = await github<{
      workflow_runs: {
        name: string;
        head_sha: string;
        status: string;
        conclusion: string | null;
        html_url: string;
      }[];
    }>(`actions/runs?head_sha=${sha}&event=push&branch=main`);
    const run = runs.find(
      ({ name, head_sha }) => name === "CI" && head_sha === sha,
    );
    if (!run) return { ok: false, detail: "no CI run for this commit" };
    return {
      ok: run.conclusion === "success",
      detail: `${run.conclusion ?? run.status}, ${run.html_url}`,
    };
  });

  await check("Vercel deployment", async () => {
    const { statuses } = await github<{
      statuses: { context: string; state: string; target_url: string | null }[];
    }>(`commits/${sha}/status`);
    const status = statuses.find(({ context }) => context === "Vercel");
    if (!status) return { ok: false, detail: "no deployment for this commit" };
    // Only the id: the address also names the account.
    const id = status.target_url?.split("/").pop();
    return {
      ok: status.state === "success" && Boolean(id),
      detail: `${status.state}, id ${id ?? "missing"}`,
    };
  });

  await check("Readiness", async () => {
    const { status, text } = await get(`${origin}/api/healthz`);
    let ok: unknown;
    try {
      ok = (JSON.parse(text) as { ok?: unknown }).ok;
    } catch {
      // Not the app's answer.
    }
    return {
      ok: status === 200 && ok === true,
      detail: `${status}, ok: ${String(ok)}`,
    };
  });

  // A repository without a stored map also answers 200, with a page that asks not to be indexed.
  let file: string | undefined;
  await check(`Map page of ${SAMPLE}`, async () => {
    const { status, text } = await get(`${origin}/${SAMPLE}`);
    file = SAMPLE_FILE.exec(text)?.[0];
    const placeholder = /<meta name="robots" content="[^"]*noindex/.test(text);
    return {
      ok: status === 200 && !placeholder && Boolean(file),
      detail: `${status}, ${placeholder ? "no stored map" : file ? "links to source files" : "no link to a source file"}`,
    };
  });

  await check("Source file link", async () => {
    if (!file) return { ok: false, detail: "the page has none to follow" };
    const { status } = await get(file);
    return { ok: status === 200, detail: `${status}, ${file}` };
  });

  await check(`Markdown of ${SAMPLE}`, async () => {
    const { status, text } = await get(`${origin}/${SAMPLE}/llms.txt`);
    const mermaid = /```mermaid\r?\n([\s\S]*?)```/.exec(text)?.[1] ?? "";
    const missing = [
      !text.includes(`# ${SAMPLE} `) && "repository name",
      // More than the line that names the diagram type.
      mermaid.split("\n").filter((line) => line.trim()).length < 2 &&
        "Mermaid diagram",
      !SAMPLE_FILE.test(text) && "source link",
    ].filter(Boolean);
    return {
      ok: status === 200 && !missing.length,
      detail: `${status}, ${missing.length ? `missing: ${missing.join(", ")}` : "name, diagram and source link present"}`,
    };
  });

  return checks;
}

async function main([address, sha]: string[]) {
  if (!address || !URL.canParse(address) || !/^[0-9a-f]{40}$/.test(sha ?? "")) {
    console.error(
      "Usage: bun run release:smoke <deployment URL> <full commit SHA>",
    );
    process.exit(2);
  }
  const { origin } = new URL(address);
  const checks = await runSmoke(origin, sha!);
  console.log(`${origin} at ${sha}, ${new Date().toISOString()}\n`);
  console.log("| Check | Result | Detail |\n| --- | --- | --- |");
  for (const { name, ok, detail } of checks)
    console.log(`| ${name} | ${ok ? "Pass" : "**Fail**"} | ${detail} |`);
  if (checks.some(({ ok }) => !ok)) process.exitCode = 1;
}

if (/release-smoke\.ts$/.test(process.argv[1] ?? ""))
  await main(process.argv.slice(2));
