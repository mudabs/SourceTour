/**
 * Draws the same screens every time, for comparing a change with the Canvas
 * design. Recipe, options and known gaps: docs/canvas-comparison.md.
 *
 * It starts its own local app with every setting blank, and its browser
 * answers each API request from fixtures.ts. A request without a sample
 * answer is refused, so nothing is stored, generated or paid for.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import puppeteer, {
  type Browser,
  type ElementHandle,
  type Page,
} from "puppeteer-core";

import {
  answer,
  FAILING_REPO,
  HELD,
  PRIVATE_REPO,
  PUBLIC_REPO,
} from "./fixtures";

type Theme = "dark" | "light";
type Steps = (page: Page) => Promise<unknown>;

export interface CanvasState {
  name: string;
  /** The design PNG this compares with; null when the design has none. */
  frame: string | null;
  route: string;
  size: readonly [width: number, height: number];
  theme: Theme;
  /** What to do once the page is open. */
  steps: Steps;
  /** The prototype controls (`data-c`) that open the same state. */
  canvas: readonly string[] | null;
}

const DESKTOP = [1024, 761] as const;
const TABLET = [736, 755] as const;
const PHONE = [390, 780] as const;
const MAP = '[data-diagram-visible="true"] .mermaid svg';

const sha256 = (image: Uint8Array) =>
  createHash("sha256").update(image).digest("hex");

/** Waits until fonts are in and nothing on the page moves; the last picture. */
async function settled(page: Page) {
  await page.evaluate(() => document.fonts.ready);
  let previous = "";
  for (let attempt = 0; attempt < 40; attempt++) {
    const image = await page.screenshot();
    const hash = sha256(image);
    if (hash === previous) return image;
    previous = hash;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("The page never stopped changing.");
}

async function clickButton(page: Page, name: string) {
  const button = await page.waitForFunction(
    (text) =>
      [...document.querySelectorAll("main button")].find(
        (element) => element.textContent?.trim() === text,
      ),
    {},
    name,
  );
  await (button as ElementHandle<Element>).click();
}
const map: Steps = async (page) => {
  await page.waitForSelector(MAP);
  await page.waitForSelector(
    '[data-repository-workspace][data-opening="false"]',
  );
  // The story loads after the map, in a closed panel.
  await page.waitForSelector('section[aria-label="Story"]');
  await settled(page);
};
const selected: Steps = async (page) => {
  await map(page);
  await page.locator(`${MAP} g.node[id*="-flowchart-node_basket-"]`).click();
  await page.waitForSelector('[aria-label="About Basket"]');
};
/** Moves to the order service; `open` shows the navigator again after it. */
const section =
  (open: boolean): Steps =>
  async (page) => {
    await map(page);
    await clickButton(page, "Web app");
    await clickButton(page, "02Order service");
    // On a phone it closes by itself after a move.
    const shown = await page.$('[role="group"][aria-label="Navigator"]');
    if (open !== Boolean(shown)) await clickButton(page, "Order service");
  };
const index: Steps = async (page) => {
  await map(page);
  await page.locator('[aria-label="Diagram index"]').click();
  await page.waitForSelector('[role="dialog"] li button');
  // A blinking cursor would change the picture.
  await page.addStyleTag({ content: "input { caret-color: transparent }" });
};
const fitted: Steps = async (page) => {
  await map(page);
  await clickButton(page, "Fit map");
};
const story: Steps = async (page) => {
  await map(page);
  await clickButton(page, "Story");
};
/** The Export menu over what `open` leaves on the screen. */
const exporting =
  (open: Steps): Steps =>
  async (page) => {
    await open(page);
    await page.locator('button[title="Export"]:not(:disabled)').click();
    await page.waitForSelector(
      '[aria-label="Export diagram"][data-open="true"]',
    );
  };
const tourTo =
  (step: number): Steps =>
  async (page) => {
    await map(page);
    await page.locator("#workspace-actions > button:last-child").click();
    await page.waitForSelector('section[aria-label="Guided tour"]');
    for (let at = 1; at < step; at++) await clickButton(page, "Next");
    await page.waitForSelector(`::-p-text(${step} of 5)`);
  };
const tour = tourTo(2);
const kind =
  (label: string, drawn = true): Steps =>
  async (page) => {
    await map(page);
    await clickButton(page, label);
    await page.waitForSelector(`section[aria-label="${label}"]`);
    if (drawn) await page.waitForSelector(MAP);
    await settled(page);
  };
const type: Steps = async (page) => {
  await kind("Class diagram")(page);
  await page.locator(`${MAP} [aria-label="Show details for Order"]`).click();
  await page.waitForSelector('[aria-label="About Order"]');
};
const rail: Steps = async (page) => {
  await map(page);
  await page.locator('[aria-label="Collapse diagrams"]').click();
  await page.mouse.move(600, 400);
};
const drawer: Steps = async (page) => {
  await map(page);
  await page.locator('[aria-label="Show all diagrams"]').click();
  await page.waitForSelector('[aria-label="Close diagrams"]');
};
const message: Steps = async (page) => {
  await kind("Sequence")(page);
  await page.locator('[aria-label^="Message 2:"]').click();
  await page.waitForSelector('section[aria-label^="About"]');
};
const phoneKind =
  (label: string): Steps =>
  async (page) => {
    await drawer(page);
    await page.evaluate(
      (text) =>
        [...document.querySelectorAll<HTMLElement>('[role="dialog"] button')]
          .find((button) => button.textContent === text)!
          .click(),
      label,
    );
    await page.waitForSelector(`section[aria-label="${label}"]`);
    await page.waitForSelector(MAP);
  };
const phoneMessage: Steps = async (page) => {
  await phoneKind("Sequence")(page);
  await page.locator('[aria-label^="Message 2:"]').click();
  await page.waitForSelector('section[aria-label^="About"]');
};
/** Opens a type, presses its button and waits for what follows. */
const making =
  (open: Steps, button: string, result: string): Steps =>
  async (page) => {
    await open(page);
    await clickButton(page, button);
    await page.waitForSelector(`::-p-text(${result})`);
    // The clock counts on: its digits, and their width, would change the
    // picture every second.
    await page.addStyleTag({
      content:
        '[aria-label$="seconds elapsed"] { visibility: hidden; flex: none; width: 3em }',
    });
  };
const stopped: Steps = async (page) => {
  await making(
    kind("Activity", false),
    "Make the Activity",
    "Reading the code",
  )(page);
  await page.locator('[aria-label="Stop making the Activity"]').click();
  await page.waitForSelector("p::-p-text(Stopped)");
};
const failure: Steps = (page) =>
  page.waitForSelector("::-p-text(Sample failure)");

const home = (
  name: string,
  frame: string,
  size: CanvasState["size"],
  theme: Theme = "dark",
): CanvasState => ({
  name,
  frame,
  route: "/",
  size,
  theme,
  steps: (page) => page.waitForSelector("#repository-input"),
  canvas: ["home"],
});
const repo = (
  name: string,
  frame: string | null,
  size: CanvasState["size"],
  steps: Steps,
  canvas: CanvasState["canvas"],
  { theme = "dark" as Theme, repository = PUBLIC_REPO } = {},
): CanvasState => ({
  name,
  frame,
  route: `/${repository}`,
  size,
  theme,
  steps,
  canvas,
});

export const STATES: readonly CanvasState[] = [
  home("home", "02-home", [1024, 710]),
  home("home-light", "04-home-light", [1024, 710], "light"),
  home("home-phone", "14-home-phone", [390, 735]),
  repo("map", "01-workspace", DESKTOP, map, []),
  repo("map-light", "03-light", DESKTOP, map, [], { theme: "light" }),
  repo("map-tablet", "05-tablet", TABLET, map, []),
  repo("rail", "06-rail", [1024, 722], rail, ["toggle"]),
  repo("map-phone", "08-phone", [390, 650], map, []),
  repo("drawer-phone", "07-picker", PHONE, drawer, ["toggle"]),
  repo("chosen-phone", null, PHONE, phoneKind("Class diagram"), [
    "toggle",
    "type-class",
  ]),
  repo("section", null, DESKTOP, section(false), ["navigator", "jump-1"]),
  repo("sections", "09-sections", DESKTOP, section(true), ["navigator"]),
  repo("sections-tablet", null, TABLET, section(true), ["navigator"], {
    theme: "light",
  }),
  repo("sections-phone", null, PHONE, section(true), ["navigator"]),
  repo("fit", "10-fit", DESKTOP, fitted, ["fit"]),
  repo("containers", "17-containers", DESKTOP, kind("C4 containers", true), [
    "type-containers",
  ]),
  repo("selected", "12-source", DESKTOP, selected, ["select-diagram_hook"]),
  repo("selected-tablet", null, TABLET, selected, ["select-diagram_hook"]),
  repo("selected-phone", null, PHONE, selected, ["select-diagram_hook"]),
  repo("selected-private", null, DESKTOP, selected, null, {
    repository: PRIVATE_REPO,
    theme: "light",
  }),
  repo("index", "11-index", DESKTOP, index, ["index"]),
  repo("index-phone", null, PHONE, index, ["index"]),
  repo("tour", "13-tour", DESKTOP, tour, ["tour", "next"]),
  repo("tour-tablet", null, TABLET, tour, ["tour", "next"]),
  repo("tour-phone", "15-phone-tour", [390, 775], tour, ["tour", "next"]),
  repo("tour-parts-phone", null, [390, 775], tourTo(4), ["tour", "next"]),
  repo("tour-missing", null, DESKTOP, tourTo(5), null, { theme: "light" }),
  repo("story", null, DESKTOP, story, null),
  repo("export", null, DESKTOP, exporting(map), null),
  repo("export-phone", null, PHONE, exporting(phoneKind("Sequence")), null),
  repo("classes", "21-classes", DESKTOP, kind("Class diagram"), ["type-class"]),
  repo(
    "classes-light",
    "28-classes-light",
    DESKTOP,
    kind("Class diagram"),
    ["type-class"],
    { theme: "light" },
  ),
  repo("type", null, DESKTOP, type, ["type-class", "select-c0"]),
  repo(
    "entities-tablet",
    "29-tablet-entities",
    TABLET,
    kind("Entity relationships", false),
    ["type-erd"],
    { theme: "light" },
  ),
  repo("sequence", "25-sequence", DESKTOP, kind("Sequence"), ["type-sequence"]),
  repo("message", "30-message", DESKTOP, message, [
    "type-sequence",
    "select-m2",
  ]),
  repo("message-phone", null, PHONE, phoneMessage, [
    "toggle",
    "type-sequence",
    "select-m2",
  ]),
  repo("stale", null, DESKTOP, kind("File dependencies"), null),
  repo("unavailable", null, DESKTOP, kind("Entity relationships", false), null),
  repo("missing", null, DESKTOP, kind("Activity", false), null),
  repo(
    "making",
    null,
    DESKTOP,
    making(kind("Activity", false), "Make the Activity", "Reading the code"),
    null,
  ),
  repo(
    "remaking",
    null,
    DESKTOP,
    making(kind("File dependencies"), "Make it again", "Reading the code"),
    null,
  ),
  repo(
    "remaking-phone",
    null,
    PHONE,
    making(phoneKind("File dependencies"), "Make it again", "Reading the code"),
    null,
  ),
  repo("needs-story", null, DESKTOP, kind("Use cases", false), null),
  repo(
    "making-story",
    null,
    DESKTOP,
    making(
      kind("Use cases", false),
      "Make the story, then the Use cases",
      "Writing the story",
    ),
    null,
  ),
  repo("stopped", null, DESKTOP, stopped, null),
  repo(
    "make-failed",
    null,
    DESKTOP,
    making(kind("Deployment", false), "Make the Deployment", "Couldn’t make"),
    null,
    { theme: "light" },
  ),
  repo("failure", null, DESKTOP, failure, null, { repository: FAILING_REPO }),
  repo("private", null, DESKTOP, map, null, {
    repository: PRIVATE_REPO,
  }),
];

/** Every setting named in these env files, commented-out ones included. */
export function settingNames(files: readonly string[]): string[] {
  return [
    ...new Set(
      files.flatMap((text) =>
        [
          ...text.matchAll(/^\s*#?\s*(?:export\s+)?([A-Z][A-Z0-9_]+)\s*=/gm),
        ].map(([, name]) => name!),
      ),
    ),
  ];
}

/**
 * The app's environment: every known setting blank. A value already set wins
 * over the .env files, so a checkout with live keys cannot reach anything.
 */
function blankEnvironment(root: string): NodeJS.ProcessEnv {
  const files = [
    ".env.example",
    ".env",
    ".env.local",
    ".env.development",
    ".env.development.local",
  ]
    .map((name) => path.join(root, name))
    .filter(existsSync);
  const names = settingNames(files.map((file) => readFileSync(file, "utf8")));
  return {
    ...process.env,
    ...Object.fromEntries(names.map((name) => [name, ""])),
    // Not a repository, so the app asks GitHub for no star count.
    NEXT_PUBLIC_GITHUB_REPO_URL: "https://github.com/",
    NEXT_TELEMETRY_DISABLED: "1",
  };
}

const answers = (origin: string) =>
  fetch(origin, { signal: AbortSignal.timeout(60_000) }).then(
    () => true,
    () => false,
  );

async function startApp(port: number) {
  const origin = `http://localhost:${port}`;
  if (await answers(origin))
    throw new Error(
      `Something already runs on port ${port}. Stop it or pass --port: only an app started here has its settings blank.`,
    );
  let log = "";
  const app = spawn(
    process.execPath,
    [
      "run",
      "--bun",
      "next",
      "dev",
      "--turbo",
      "-p",
      `${port}`,
      "-H",
      "localhost",
    ],
    {
      env: blankEnvironment(process.cwd()),
      // Its own process group, so stopping it stops Next's workers too.
      detached: process.platform !== "win32",
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  const keep = (chunk: Buffer) => (log = (log + String(chunk)).slice(-2_000));
  app.stdout.on("data", keep);
  app.stderr.on("data", keep);
  const deadline = Date.now() + 120_000;
  while (!(await answers(origin))) {
    if (app.exitCode !== null || Date.now() > deadline) {
      stopApp(app);
      throw new Error(`The app did not start:\n${log}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return { app, origin };
}

function stopApp(app: ChildProcess) {
  if (!app.pid || app.exitCode !== null) return;
  if (process.platform === "win32")
    spawnSync("taskkill", ["/PID", `${app.pid}`, "/T", "/F"]);
  else process.kill(-app.pid);
}

/** A clean visitor: no history, fixed clock zone and language, no motion. */
async function openPage(browser: Browser, state: CanvasState) {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  const [width, height] = state.size;
  await page.setViewport({ width, height, deviceScaleFactor: 1 });
  await page.emulateTimezone("UTC");
  await page.emulateMediaFeatures([
    { name: "prefers-color-scheme", value: state.theme },
    { name: "prefers-reduced-motion", value: "reduce" },
  ]);
  return page;
}

async function openState(
  browser: Browser,
  origin: string,
  state: CanvasState,
  refused: Set<string>,
) {
  const page = await openPage(browser, state);
  await page.evaluateOnNewDocument(() => {
    // The star reminder appears on its own schedule.
    localStorage.setItem("hasShownStarReminder", "true");
    document.addEventListener("DOMContentLoaded", () => {
      const style = document.createElement("style");
      style.textContent = "nextjs-portal { display: none }";
      document.head.append(style);
    });
  });
  await page.setRequestInterception(true);
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.protocol === "data:" || url.protocol === "blob:")
      return void request.continue();
    const local = url.origin === origin;
    if (local && !url.pathname.startsWith("/api/"))
      return void request.continue();
    const reply = local ? answer(url, request.postData()) : null;
    if (!reply) {
      refused.add(
        `${state.name}: ${request.method()} ${url.origin}${url.pathname}`,
      );
      return void request.abort();
    }
    if (reply === HELD) {
      // Only these states press the button that starts a run.
      if (!/^(re)?making|^stopped$/.test(state.name))
        refused.add(`${state.name}: started ${url.pathname}`);
      return;
    }
    void request.respond({
      status: reply.status,
      contentType: "application/json",
      body: JSON.stringify(reply.body),
    });
  });
  await page.goto(origin + state.route, { timeout: 90_000 });
  await state.steps(page);
  return page;
}

async function picture(page: Page, file: string) {
  const image = await settled(page);
  writeFileSync(file, image);
  return sha256(image);
}

async function capturePrototype(
  browser: Browser,
  prototype: string,
  state: CanvasState,
  file: string,
) {
  const page = await openPage(browser, state);
  const address = pathToFileURL(prototype).href;
  await page.setRequestInterception(true);
  page.on("request", (request) =>
    request.url() === address || /^(data|blob):/.test(request.url())
      ? void request.continue()
      : void request.abort(),
  );
  await page.goto(address);
  for (const control of state.canvas ?? [])
    await page.$eval(`[data-c="${control}"]`, (element) =>
      element.dispatchEvent(
        new MouseEvent("click", { bubbles: true, detail: 1 }),
      ),
    );
  await picture(page, file);
  await page.browserContext().close();
}

interface Result {
  state: CanvasState;
  prototype: boolean;
  hash: string;
  layoutHash: string;
}

const reviewPage = (results: readonly Result[]) => `<!doctype html>
<meta charset="utf-8"><title>Canvas comparison</title>
<style>body{font:14px system-ui;margin:24px;background:#888}section{margin-bottom:40px}
div{display:flex;gap:12px;overflow:auto}figure{margin:0}img{display:block}</style>
${results
  .map(({ state, prototype }) => {
    const shots = [
      ...(prototype ? [["Canvas", `${state.name}.canvas.png`]] : []),
      ["App", `${state.name}.png`],
      ["App, diagram hidden", `${state.name}.layout.png`],
    ];
    return `<section><h2>${state.name}</h2><p>${state.size.join(" × ")}, ${state.theme}, ${state.route}. Design frame: ${state.frame ?? "none"}</p><div>${shots
      .map(
        ([label, src]) =>
          `<figure><figcaption>${label}</figcaption><img src="${src}" alt=""></figure>`,
      )
      .join("")}</div></section>`;
  })
  .join("\n")}
`;

async function main() {
  const { values } = parseArgs({
    options: {
      out: { type: "string", default: "tmp/canvas-states" },
      only: { type: "string", default: "" },
      show: { type: "string" },
      canvas: { type: "string" },
      port: { type: "string", default: "3210" },
    },
  });
  const wanted = values.show
    ? STATES.filter(({ name }) => name === values.show)
    : STATES.filter(({ name }) => new RegExp(values.only).test(name));
  if (!wanted.length)
    throw new Error(
      `No such state. Choose from: ${STATES.map(({ name }) => name).join(", ")}`,
    );
  if (values.canvas && !existsSync(values.canvas))
    throw new Error(`No prototype at ${values.canvas}.`);

  const browser = await puppeteer.launch({
    ...(process.env.CHROME_PATH
      ? { executablePath: process.env.CHROME_PATH }
      : { channel: "chrome" as const }),
    headless: !values.show,
    args: ["--hide-scrollbars", "--lang=en-US"],
  });
  let app: ChildProcess | undefined;
  for (const signal of ["SIGINT", "SIGTERM"] as const)
    process.once(signal, () => {
      if (app) stopApp(app);
      process.exit(1);
    });
  try {
    const started = await startApp(Number(values.port));
    app = started.app;
    const refused = new Set<string>();

    if (values.show) {
      await openState(browser, started.origin, wanted[0]!, refused);
      console.log(`Showing ${values.show}. Close the browser to finish.`);
      await new Promise((resolve) => browser.once("disconnected", resolve));
      return;
    }

    const out = path.resolve(values.out);
    mkdirSync(out, { recursive: true });
    const results: Result[] = [];
    const failures: string[] = [];
    const capture = async (state: CanvasState) => {
      const file = (kind: string) => path.join(out, `${state.name}${kind}.png`);
      const page = await openState(browser, started.origin, state, refused);
      const hash = await picture(page, file(""));
      await page.addStyleTag({
        content: ".mermaid { visibility: hidden !important }",
      });
      const layoutHash = await picture(page, file(".layout"));
      await page.browserContext().close();
      const prototype = Boolean(values.canvas && state.canvas);
      if (prototype)
        await capturePrototype(browser, values.canvas!, state, file(".canvas"));
      results.push({ state, prototype, hash, layoutHash });
    };
    const queue = [...wanted];
    await Promise.all(
      Array.from({ length: 3 }, async () => {
        for (let state = queue.shift(); state; state = queue.shift())
          await capture(state).catch((error: unknown) =>
            failures.push(`${state!.name}: ${String(error)}`),
          );
      }),
    );
    results.sort((a, b) => STATES.indexOf(a.state) - STATES.indexOf(b.state));
    const table = results
      .map(
        ({ state, hash, layoutHash }) =>
          `${state.name.padEnd(16)} ${state.size.join("x").padEnd(9)} ${state.theme.padEnd(5)} ${hash.slice(0, 12)} ${layoutHash.slice(0, 12)}`,
      )
      .join("\n");
    writeFileSync(path.join(out, "hashes.txt"), `${table}\n`);
    writeFileSync(path.join(out, "index.html"), reviewPage(results));
    console.log(table);
    console.log(
      `\n${results.length} states in ${path.join(out, "index.html")}`,
    );
    for (const line of [...refused].sort()) console.error(`Refused ${line}`);
    for (const line of failures) console.error(`FAILED ${line}`);
    if (refused.size || failures.length) process.exitCode = 1;
  } finally {
    await browser.close().catch(() => undefined);
    if (app) stopApp(app);
  }
}

if (/canvas-states[\\/]capture\.ts$/.test(process.argv[1] ?? "")) await main();
