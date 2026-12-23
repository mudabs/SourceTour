import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const mocks = vi.hoisted(() => ({ generateStructuredOutput: vi.fn() }));
vi.mock("~/server/generate/openai", () => ({
  generateStructuredOutput: mocks.generateStructuredOutput,
}));
vi.mock("~/server/generate/model-config", () => ({
  getGenerationProvider: () => "openai",
  getModel: () => "test-model",
}));

import { DIAGRAM_KIND_OPTIONS } from "~/features/diagram/kinds";
import { sanitizeMermaidSourceForRender } from "~/features/diagram/mermaid-security";
import { validateMermaidSyntax } from "~/server/generate/mermaid";
import type { TargetedFiles } from "~/server/generate/targeted-files";
import {
  buildStateMachine,
  MAX_STATES,
  MAX_TRANSITIONS,
  readLifecycleWithModel,
} from "./state-machine";
import { readMachines, type Machine } from "./xstate-parser";

/** A machine as plain text: one line per transition, by path. */
const arrows = ({ transitions }: Machine) =>
  transitions.map(
    ({ from, to, label }) =>
      `${from.path.join(".") || "(machine)"} -${label}-> ${to.path.join(".")}`,
  );
const only = (text: string, path = "src/a.machine.ts") => {
  const machines = readMachines(path, text);
  expect(machines).toHaveLength(1);
  return machines[0]!;
};

const build = (
  files: Record<string, string>,
  extra: Partial<TargetedFiles> = {},
) =>
  buildStateMachine({
    read: {
      kind: "state",
      files: Object.entries(files).map(([path, text]) => ({ path, text })),
      skipped: [],
      treeTruncated: false,
      ...extra,
    },
    readLifecycle: readLifecycleWithModel({
      signal: new AbortController().signal,
    }),
  });
async function ready(promise: ReturnType<typeof build>) {
  const result = await promise;
  if (!result.available) throw new Error(result.reason);
  expect(await validateMermaidSyntax(result.mermaid)).toEqual({ valid: true });
  expect(sanitizeMermaidSourceForRender(result.mermaid)).toBe(result.mermaid);
  return result;
}
const reply = (output: object) =>
  mocks.generateStructuredOutput.mockResolvedValue({
    output: { name: "Order", states: [], transitions: [], ...output },
  });

beforeEach(() => mocks.generateStructuredOutput.mockReset());

const CHECKOUT = `
import { setup, assign } from "xstate";
enum Step { Paying = "paying", Done = "done" }
const RETRY_MS = 1000;
export const checkoutMachine = setup({ guards: { hasItems: () => true } }).createMachine({
  id: "checkout",
  initial: "cart",
  on: { RESET: { target: ".cart" }, LOG: { actions: "log" } },
  states: {
    cart: {
      on: {
        ADD: { actions: assign({ n: 1 }) },
        PAY: [{ guard: "hasItems", target: Step.Paying }, { guard: not("hasItems"), target: "cart" }],
      },
    },
    [Step.Paying]: {
      initial: "entering",
      states: {
        entering: { on: { SUBMIT: "checking" } },
        checking: {
          invoke: { src: "charge", onDone: { target: "#checkout.done" }, onError: "entering" },
          after: { [RETRY_MS]: "entering", LONG: { target: "#gone" } },
        },
        back: { type: "history", target: "entering" },
        accepted: { type: "final" },
      },
      onDone: "done",
    },
    gone: { id: "gone", always: [{ guard: { type: "expired" }, target: "cart" }] },
    done: { type: "final" },
  },
} as const);
`;

describe("XState parser", () => {
  it("reads a machine's states and transitions exactly", () => {
    const machine = only(CHECKOUT);
    expect(arrows(machine)).toEqual([
      "(machine) -RESET-> cart",
      "cart -PAY [hasItems]-> paying",
      "cart -PAY [not hasItems]-> cart",
      "paying -done-> done",
      "paying.entering -SUBMIT-> paying.checking",
      "paying.checking -after 1000 ms-> paying.entering",
      "paying.checking -after LONG-> gone",
      "paying.checking -done: charge-> done",
      "paying.checking -error: charge-> paying.entering",
      "paying.back -default-> paying.entering",
      "gone -always [expired]-> cart",
    ]);
    expect(machine.unread).toBe(0);
    expect(machine.root.name).toBe("checkout");
    expect(machine.root.initial?.name).toBe("cart");
    expect(machine.root.stays).toEqual(["LOG"]);
    const [cart, paying, , done] = machine.root.children;
    expect(cart!.stays).toEqual(["ADD"]);
    expect(paying!.children.map(({ name, kind }) => `${name} ${kind}`)).toEqual(
      ["entering normal", "checking normal", "back history", "accepted final"],
    );
    expect(done!.kind).toBe("final");
  });

  it("reads v4 machines, JavaScript with JSX, and several in one file", () => {
    const machines = readMachines(
      "src/machines/all.js",
      `const view = <Machine />;
       const states = { on: { on: { "": { target: "off", cond: "tired" } } }, off: {} };
       export const light = Machine({ initial: "on", states });
       export default createMachine({ states: { a: { on: { GO: "b", OLD: undefined } }, b: {} } });`,
    );
    expect(machines.map(({ root }) => root.name)).toEqual(["light", "machine"]);
    expect(machines.map(arrows)).toEqual([
      ["on -always [tired]-> off"],
      ["a -GO-> b"],
    ]);
  });

  it("counts what other code sets instead of guessing it", () => {
    const machine = only(`
      import { shared, NEXT } from "./shared";
      createMachine({
        initial: pick(),
        states: {
          ...shared,
          [NEXT]: {},
          a: { on: { GO: { target: NEXT }, MISS: "nowhere", OK: { guard: () => true, target: "b" } } },
          b: {},
        },
      });`);
    expect(arrows(machine)).toEqual(["a -OK [condition]-> b"]);
    expect(machine.root.initial).toBeNull();
    expect(machine.unread).toBe(5);
  });

  it("ignores other functions of the same name and stops at a bound", () => {
    expect(
      readMachines(
        "a.ts",
        `createMachine({ idle: state() }); createMachine(x)`,
      ),
    ).toEqual([]);
    const doubling = Array.from(
      { length: 18 },
      (_, i) => `const s${i} = { states: { a: s${i + 1}, b: s${i + 1} } };`,
    ).join("\n");
    const machine = only(`${doubling}\nconst s18 = {};\ncreateMachine(s0);`);
    expect(machine.unread).toBeGreaterThan(0);
    // A constant that contains itself ends too.
    expect(
      only(`const x = { states: { x } }; createMachine(x);`).unread,
    ).toBeGreaterThan(0);
  });
});

describe("state machine diagram", () => {
  it("draws a parsed machine without a model, each state citing its file", async () => {
    const result = await ready(
      build({ "src/checkout.machine.ts": CHECKOUT, "src/store.ts": "x" }),
    );
    expect(result.mermaid).toBe(
      `stateDiagram-v2
  state "checkout" as s0 {
    [*] --> s1
    state "cart" as s1
    state "paying" as s2 {
      [*] --> s3
      state "entering" as s3
      state "checking" as s4
      state "back (history)" as s5
      state "accepted" as s6
      s6 --> [*]
    }
    state "gone" as s7
    state "done" as s8
    s8 --> [*]
  }
  s0 --> s1 : RESET
  s1 --> s2 : PAY [hasItems]
  s1 --> s1 : PAY [not hasItems]
  s2 --> s8 : done
  s3 --> s4 : SUBMIT
  s4 --> s3 : after 1000 ms
  s4 --> s7 : after LONG
  s4 --> s8 : done: charge
  s4 --> s3 : error: charge
  s5 --> s3 : default
  s7 --> s1 : always [expired]`,
    );
    expect(result.model).toBeNull();
    expect(mocks.generateStructuredOutput).not.toHaveBeenCalled();
    expect(result.summary).toBe(
      "8 states and 11 transitions in 1 machine, parsed from the code without AI.",
    );
    // Nine boxes with the machine's own, and eleven arrows.
    expect(Object.keys(result.evidence)).toHaveLength(20);
    expect(new Set(Object.values(result.evidence).flat())).toEqual(
      new Set(["src/checkout.machine.ts"]),
    );
    expect(result.parts!.s4).toEqual({
      title: "paying.checking",
      lines: [
        "Parsed from src/checkout.machine.ts.",
        "Goes to:",
        "after 1000 ms → paying.entering",
        "after LONG → gone",
        "done: charge → done",
        "error: charge → paying.entering",
      ],
    });
  });

  it("separates parallel regions and keeps hostile text inside labels", async () => {
    const result = await ready(
      build({
        "a.machine.ts": `createMachine({ id: 'x"] %%{init: {}}%%', type: "parallel", states: {
          bold: { initial: "off", states: { off: { on: {
            "a::b:": "on", "click x\\n--> [*]": "on", ":::": "on", "%%{init}%%;#quot;": "on" } }, on: {} } },
          'end\\n  click s1 "javascript:x"': {},
        } })`,
      }),
    );
    expect(result.mermaid).toContain("    --\n");
    expect(result.mermaid).not.toContain("%%");
    expect(result.mermaid).not.toMatch(/^\s*click/m);
    expect(result.mermaid).toContain("s2 --> s3 : a:b\n");
    expect(result.mermaid).toMatch(/s2 --> s3\n/);
  });

  it("keeps underscores that Mermaid would read as italics or bold", async () => {
    const result = await ready(
      build({
        "src/a.machine.ts": `
          import { createMachine } from "xstate";
          export const m = createMachine({
            id: "m",
            initial: "__init__",
            states: { __init__: { on: { _go_: "not_ready" } }, not_ready: {} },
          });`,
      }),
    );
    expect(result.mermaid).toContain('state "\u2060__init__\u2060" as ');
    expect(result.mermaid).toContain(" : \u2060_go_\u2060");
    expect(result.mermaid).toContain('state "not_ready" as ');
    expect(JSON.stringify(result.parts)).not.toContain("\u2060");
  });

  it("draws the three largest machines, then leaves out states and transitions, past the limits", async () => {
    const machine = (name: string, states: number) =>
      `createMachine({ id: "${name}", states: { ${Array.from({ length: states }, (_, i) => `n${i}: { on: { GO: "n${(i + 1) % states}", BACK: "n0", UP: "n1" } }`).join(", ")} } });`;
    const several = await ready(
      build({
        "a.machine.ts":
          machine("a", 3) +
          machine("b", 20) +
          machine("c", 30) +
          machine("d", 2) +
          machine("e", 1),
      }),
    );
    expect(several.mermaid.match(/^ {2}state "\w+"/gm)).toEqual([
      '  state "c"',
      '  state "a"',
      '  state "d"',
    ]);
    expect(several.parts!.s32!.title).toBe("a: n0");
    expect(several.summary).toContain(
      "21 more states, with 2 whole machines, left out",
    );
    const one = await ready(build({ "a.machine.ts": machine("a", 60) }));
    expect(one.mermaid.match(/ as s\d+/g)).toHaveLength(MAX_STATES);
    expect(one.mermaid.match(/^ {2}s\d+ --> /gm)).toHaveLength(MAX_TRANSITIONS);
    expect(one.mermaid).not.toContain("undefined");
    expect(one.summary).toContain("21 more states left out");
  });

  const STORE = `type Status = "draft" | "paid" | "sent" | "void";
const status = "draft";
function pay(o) { if (o.status === "draft") o.status = "paid"; }`;

  it("keeps a model-read state or transition only when its file names it", async () => {
    const file = "src/order.reducer.ts";
    reply({
      states: [
        { name: "draft", kind: "initial", file },
        { name: "paid", kind: "normal", file },
        { name: "sent", kind: "final", file },
        { name: "refunded", kind: "final", file },
        { name: "void", kind: "final", file: "src/other.ts" },
      ],
      transitions: [
        { from: "draft", to: "paid", event: "pay", file },
        { from: "paid", to: "sent", event: "", file },
        { from: "paid", to: "sent", event: "ship", file },
        { from: "paid", to: "refunded", event: "", file },
        { from: "draft", to: "paid", event: "pay", file: "" },
        { from: "", to: "draft", event: "status", file },
        { from: "", to: "sent", event: "reopen", file },
      ],
    });
    const result = await ready(build({ [file]: STORE }));
    expect(result.mermaid).toBe(
      `stateDiagram-v2
  state "Order" as s0 {
    [*] --> s1
    state "draft" as s1
    state "paid" as s2
    state "sent" as s3
    s3 --> [*]
  }
  s1 --> s2 : pay
  s2 --> s3
  s0 --> s1 : status`,
    );
    expect(result.model).toBe("test-model");
    expect(result.summary).toContain("6 of the states and transitions");
    expect(result.summary).toContain("starts from any state");
    expect(result.evidence).toEqual({
      s1: [file],
      s2: [file],
      s3: [file],
      t0: [file],
      t1: [file],
      t2: [file],
    });
    expect(result.parts!.s1!.lines).toContain(`pay → paid (${file})`);
  });

  it("reads a machine passed through a helper, says so, and tells same names apart", async () => {
    const machine = `const config = { id: "api", states: { a: { on: { GO: "b" } }, b: {} } };`;
    const result = await ready(
      build({
        "src/a.machine.ts": `${machine} createMachine(withLogs(config, true));`,
        "src/b.machine.ts": `${machine} createMachine(config); createMachine(load());`,
      }),
    );
    expect(result.mermaid).toContain('state "api (a.machine.ts)" as s0');
    expect(result.mermaid).toContain('state "api (b.machine.ts)" as s3');
    expect(result.summary).toBe(
      "4 states and 2 transitions in 2 machines, parsed from the code without AI. 1 machine is drawn as written, but passed through a helper function that may change it.",
    );
  });

  it("falls back to the model when a machine is not written out", async () => {
    reply({});
    const result = await build({
      "a.machine.ts": "export const m = createMachine(config);",
      "b.machine.ts": "createMachine({{{",
    });
    expect(mocks.generateStructuredOutput).toHaveBeenCalledOnce();
    expect(result).toMatchObject({
      available: false,
      reason: expect.stringContaining("a.machine.ts, b.machine.ts") as string,
    });
  });

  it("is not available without a clear set of states", async () => {
    expect(await build({})).toMatchObject({
      available: false,
      reason: "No state machine, reducer, store or status files were found.",
    });
    expect(mocks.generateStructuredOutput).not.toHaveBeenCalled();

    // States with no transition between them are a list, not a machine.
    const file = "src/store.ts";
    reply({
      states: ["draft", "paid"].map((name) => ({ name, kind: "normal", file })),
    });
    expect(await build({ [file]: STORE })).toMatchObject({ available: false });
  });

  it("is offered on the page", () => {
    expect(DIAGRAM_KIND_OPTIONS.map(({ id }) => id)).toContain("state-machine");
  });
});
