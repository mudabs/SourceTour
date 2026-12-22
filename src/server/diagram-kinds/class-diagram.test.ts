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
  buildClassDiagram,
  MAX_DRAWN_FIELDS,
  MAX_RELATIONS,
  MAX_TYPES,
  MAX_LEAVES,
  readTypesWithModel,
} from "./class-diagram";

const build = (
  files: Record<string, string>,
  extra: Partial<TargetedFiles> = {},
  /** Files the repository has, but that were not read. */
  unread: string[] = [],
) =>
  buildClassDiagram({
    read: {
      kind: "types",
      files: Object.entries(files).map(([path, text]) => ({ path, text })),
      skipped: [],
      treeTruncated: false,
      ...extra,
    },
    pathTypes: new Map(
      [...Object.keys(files), ...unread].map((path) => [path, "blob" as const]),
    ),
    readOtherTypes: readTypesWithModel({
      signal: new AbortController().signal,
    }),
  });

async function ready(promise: ReturnType<typeof build>, sources: string[]) {
  const result = await promise;
  if (!result.available) throw new Error(result.reason);
  expect(await validateMermaidSyntax(result.mermaid)).toEqual({ valid: true });
  expect(sanitizeMermaidSourceForRender(result.mermaid)).toBe(result.mermaid);

  // Without the joiners that keep underscores from being read as formatting.
  const mermaid = result.mermaid.replaceAll("\u2060", "");
  const lines = mermaid.split("\n");
  const names = new Map(
    lines.flatMap((line) => {
      const match = /^ {2}class (c\d+)\["(.*)"\] \{$/.exec(line);
      return match ? [[match[1]!, match[2]!] as const] : [];
    }),
  );
  const arrows = lines.flatMap((line) => {
    const match = /^ {2}(c\d+) (\S+) (c\d+)(?: : (.*))?$/.exec(line);
    return match
      ? [
          [names.get(match[1]!), match[2], names.get(match[3]!), match[4]]
            .filter(Boolean)
            .join(" "),
        ]
      : [];
  });
  // Every class and relation drawn cites a file that was read.
  expect(Object.keys(result.evidence).sort()).toEqual(
    [...names.keys(), ...arrows.map((_, index) => `r${index}`)].sort(),
  );
  for (const paths of Object.values(result.evidence)) {
    expect(paths).toHaveLength(1);
    expect(sources).toContain(paths[0]);
  }
  const part = (name: string) =>
    Object.values(result.parts!).find(({ title }) => title === name)!;
  return { ...result, mermaid, names: [...names.values()], arrows, part };
}
const draw = (files: Record<string, string>, unread?: string[]) =>
  ready(build(files, {}, unread), Object.keys(files));

beforeEach(() => mocks.generateStructuredOutput.mockReset());

describe("class diagram", () => {
  it("is offered on the page and marked as able to use a model", async () => {
    const { DIAGRAM_KINDS } = await import("./kinds");
    expect(DIAGRAM_KINDS.get("class")).toMatchObject({ usesModel: true });
    expect(DIAGRAM_KIND_OPTIONS.some(({ id }) => id === "class")).toBe(true);
  });

  it("parses classes, interfaces, enums and aliases with their relations, without a model", async () => {
    const result = await draw({
      "src/models/user.ts": `
        import type { Entity } from "../types/entity";
        import { Role } from "../types/entity";
        export abstract class Base { protected createdAt: Date = new Date(); }
        export class User extends Base implements Entity {
          static count = 0;
          #secret?: string;
          readonly id!: string;
          constructor(private role: Role, name: string) { super(); }
          save(): void {}
        }`,
      "src/types/entity.ts": `
        import type { User } from "~/models/user";
        export interface Entity { id: string }
        export enum Role { Admin = "admin", Member = "member" }
        export type Team = Readonly<Entity & { owner: User; members?: Map<string, User[]> }>;
        export type Id = string;`,
    });
    expect(result.model).toBeNull();
    expect(mocks.generateStructuredOutput).not.toHaveBeenCalled();
    expect(result.names.sort()).toEqual([
      "Base",
      "Entity",
      "Role",
      "Team",
      "User",
    ]);
    expect(result.arrows.sort()).toEqual([
      "Team --> User owner, members",
      "Team ..> Entity",
      "User --> Role role",
      "User --|> Base",
      "User ..|> Entity",
    ]);
    for (const line of [
      "<<abstract class>>",
      "#createdAt: Date",
      "-_secret?: string",
      "-role: Role",
      "+save()",
      "+members?: Map‹string, User[]›",
      "+Admin",
    ])
      expect(result.mermaid).toContain(`    ${line}\n`);
    expect(result.part("User").lines).toEqual(
      expect.arrayContaining([
        "Parsed from src/models/user.ts.",
        "Extends: Base",
        "Implements: Entity",
        "Team: uses (owner, members)",
        "#secret?: string",
      ]),
    );
    expect(result.summary).toContain("1 plain type");
    expect(result.summary).toContain(
      "The types drawn come from src/types/entity.ts, src/models/user.ts.",
    );
  });

  it("shows the comment on each field, and fields that accept any key", async () => {
    const { mermaid, arrows, part } = await draw({
      "types/a.ts": `
        export interface B { x: 1 }
        export interface A {
          /**
           * The browser: shared by
           * all tabs.
           */
          b: string;
          n: number; // how many
          plain: string;
          // About nothing in particular.

          apart: string;
          // One.
          // Two.
          two: string;
          /** ${"long ".repeat(60)} */
          long: string;
          [detail: string]: B;
        }`,
    });
    expect(part("A").lines.slice(-7, -2)).toEqual([
      "b: string — The browser: shared by all tabs.",
      "n: number — how many",
      "plain: string",
      "apart: string",
      "two: string — One. Two.",
    ]);
    expect(part("A").lines.at(-2)).toMatch(/^long: string — long .{100,140}…$/);
    expect(part("A").lines.at(-1)).toBe("[detail]: B — any string key");
    expect(arrows).toEqual(["A --> B [detail]"]);
    expect(mermaid).not.toContain("browser");
  });

  it("follows imports and re-exports to the declaration meant, not to one of the same name", async () => {
    const { arrows, summary } = await draw(
      {
        "src/types/index.ts": `
          export * from "./shop";
          export { default as Account } from "./account";`,
        "src/types/shop.ts": `export interface Config { shop: string }`,
        "src/types/account.ts": `
          interface AccountRow { id: string }
          export default AccountRow;`,
        "src/types/other.ts": `export interface Config { other: string }`,
        "src/types/page.ts": `
          import type { Config, Account } from ".";
          import * as Other from "./other";
          import type { Config as Remote } from "some-package";
          import type { Hidden } from "../hidden";
          import type { Config as Wrong } from "../hidden";
          interface Page {
            config: Config; account: Account; other: Other.Config; remote: Remote;
            hidden: Hidden; wrong: Wrong; global: Config2; run: (config: Other.Config) => void;
          }`,
      },
      ["src/hidden.ts"],
    );
    expect(arrows).toEqual([
      "Page --> Config (shop.ts) config",
      "Page --> AccountRow account",
      "Page --> Config (other.ts) other",
    ]);
    expect(summary).toContain("2 references to types in repository files");
  });

  it("reads types inside module, global and namespace blocks", async () => {
    const { arrows } = await draw({
      "types/env.d.ts": `
        declare namespace App { interface Session { user: Account } }
        interface Account { id: string }`,
      "types/page.d.ts": `
        export {};
        declare global { interface Window { session: App.Session } }
        declare module "lib" { interface Extra { window: Window } }`,
    });
    expect(arrows).toEqual([
      "Session --> Account user",
      "Window --> Session session",
      "Extra --> Window window",
    ]);
  });

  it("keeps hostile or awkward names and types from changing the diagram", async () => {
    const { mermaid, arrows } = await draw({
      "types/a.ts": `
        export interface B { x: 1 }
        export interface A {
          "a: b }; click c0 \\"x\\"": B;
          "%%{init: {}}%%": B;
          fn: (b: B) => void;
          obj: { b: B };
          text: "a" | "b*";
          last: "$";
        }`,
    });
    expect(arrows).toEqual([
      "A --> B a__b____click_c0__x_, ___init_______ and 1 more",
    ]);
    expect(mermaid).not.toContain("%%");
    expect(mermaid).toContain("    +fn: …\n");
    expect(mermaid).toContain("    +obj: …\n");
    expect(mermaid).toContain("    +text: 'a' | 'b_'\n");
  });

  it("keeps underscores that Mermaid would read as italics or bold", async () => {
    const result = await build({
      "types/a.ts":
        "export class _A_ { _id_: _B_[] = []; created_at = 1; __init__() {} }\nexport interface _B_ { x: 1 }",
    });
    if (!result.available) throw new Error(result.reason);
    const marks = result.mermaid.match(
      /(?<![\p{L}\p{N}_\u2060])_|_(?![\p{L}\p{N}_\u2060])/gu,
    );
    expect(marks).toBeNull();
    expect(result.mermaid).toContain("+\u2060__init__\u2060()");
    expect(result.mermaid).toContain("+created_at");
  });

  it("draws the most referred to types up to the cap and says what was left out", async () => {
    // Every type refers to the last ten, and each to the next, so all are referred to.
    const names = Array.from({ length: 60 }, (_, index) => `T${index}`);
    const {
      names: drawn,
      summary,
      mermaid,
      arrows,
    } = await draw({
      "types/all.ts": names
        .map((name, index) => {
          const used = [...names.slice(50), names[(index + 1) % 60]!];
          return `export interface ${name} { ${used.map((to) => `${to.toLowerCase()}: ${to}`).join("; ")} }`;
        })
        .join("\n"),
    });
    expect(drawn).toHaveLength(MAX_TYPES);
    expect(drawn.slice(0, 10).sort()).toEqual(names.slice(50));
    expect(arrows).toHaveLength(MAX_RELATIONS);
    expect(summary).toContain("The types most referred to are drawn");
    expect(summary).toContain(`${60 - MAX_TYPES} more types and the relations`);
    expect(summary).toContain(`At most ${MAX_RELATIONS} relations are drawn.`);
    expect(mermaid).toContain(`… ${11 - MAX_DRAWN_FIELDS} more fields`);
  });

  it("draws only a few of the types that only refer to one type, or to none", async () => {
    const children = Array.from({ length: 12 }, (_, index) => `C${index}`);
    const { names, summary, part } = await draw({
      "types/all.ts": [
        "export class Parent { id = 1 }",
        ...children.map((name) => `export class ${name} extends Parent {}`),
        ...children.map((name) => `export class Lone${name} {}`),
      ].join("\n"),
    });
    const few = children.slice(0, MAX_LEAVES);
    expect(names).toEqual([
      "Parent",
      ...few,
      ...few.map((name) => `Lone${name}`),
    ]);
    expect(summary).toContain(`${2 * (12 - MAX_LEAVES)} more types`);
    // The panel still lists them all.
    expect(part("Parent").lines).toContain("C11: extends");
  });

  it("limits a row of types that only an undrawn type also uses", async () => {
    // Each child is also used by a type of its own, which ranks too low to be drawn.
    const children = Array.from({ length: 30 }, (_, index) => `C${index}`);
    const { names } = await draw({
      "types/all.ts": [
        "export class Parent { id = 1 }",
        ...children.map((name) => `export class ${name} extends Parent {}`),
        ...children.map((name) => `export class Uses${name} { a?: ${name} }`),
      ].join("\n"),
    });
    expect(names.length).toBeLessThanOrEqual(MAX_TYPES);
    expect(names).toContain("Parent");
    const alone = names.filter(
      (name) => name.startsWith("C") && !names.includes(`Uses${name}`),
    );
    expect(alone.length).toBeLessThanOrEqual(MAX_LEAVES);
  });

  it("sends only other languages to a model and keeps only what the cited file names", async () => {
    mocks.generateStructuredOutput.mockResolvedValue({
      output: {
        types: [
          {
            name: "Order",
            kind: "class",
            file: "app/models/order.py",
            fields: [
              { name: "customer", type: "Customer" },
              { name: "invented", type: "str" },
            ],
          },
          {
            name: "Customer",
            kind: "class",
            file: "app/models/order.py",
            fields: [],
          },
          {
            name: "Ghost",
            kind: "class",
            file: "app/models/order.py",
            fields: [],
          },
          {
            name: "Order",
            kind: "class",
            file: "app/models/unsent.py",
            fields: [],
          },
        ],
        relations: [
          {
            from: "Order",
            to: "Customer",
            kind: "uses",
            field: "customer",
            file: "app/models/order.py",
          },
          {
            from: "Order",
            to: "Ghost",
            kind: "uses",
            field: "",
            file: "app/models/order.py",
          },
          {
            from: "Order",
            to: "Customer",
            kind: "extends",
            field: "",
            file: "app/models/unsent.py",
          },
        ],
      },
    });
    const files = {
      "app/models/order.py":
        "class Customer: pass\nclass Order:\n    customer: Customer",
      "web/types/page.ts": "export interface Page { title: string }",
    };
    const result = await draw(files);
    const { userPrompt } = mocks.generateStructuredOutput.mock.calls[0]![0] as {
      userPrompt: string;
    };
    expect(mocks.generateStructuredOutput).toHaveBeenCalledTimes(1);
    expect(userPrompt).toContain("=== app/models/order.py ===");
    expect(userPrompt).not.toContain("Page");
    expect(result.model).toBe("test-model");
    expect(result.names.sort()).toEqual(["Customer", "Order", "Page"]);
    expect(result.arrows).toEqual(["Order --> Customer customer"]);
    expect(result.summary).toContain("5 of the types, fields and relations");
    expect(result.summary).toContain("except 2 types in other languages");
    expect(result.part("Order").lines[0]).toContain(
      "check it against the file",
    );
    expect(result.part("Page").lines[0]).toBe("Parsed from web/types/page.ts.");
  });

  it("is not available without type files, or when none declares a type with fields", async () => {
    expect(await build({})).toEqual({
      available: false,
      reason: "No type, model or interface files were found.",
    });
    const plain = await build(
      { "types/id.ts": "export type Id = string;" },
      { skipped: [{ path: "types/big.ts", reason: "too-large" }] },
    );
    expect(plain).toMatchObject({ available: false });
    expect(plain).toHaveProperty(
      "reason",
      expect.stringContaining("1 more type file not read."),
    );
  });
});
