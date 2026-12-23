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
  classDiagram,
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

  it("follows imports to declaration files, before a script beside them", async () => {
    const { arrows } = await draw(
      {
        "types/user.d.ts": "export interface User { id: string }",
        "types/shop/index.d.ts": "export interface Shop { id: string }",
        "types/cart.d.mts": "export interface Cart { id: string }",
        "types/express.d.ts": "export interface Request { id: string }",
        "types/page.ts": `
          import type { User } from "./user";
          import type { Shop } from "./shop";
          import type { Cart } from "./cart.mjs";
          import type { Request } from "express";
          export interface Page { user: User; shop: Shop; cart: Cart; request: Request }`,
      },
      ["types/user.js"],
    );
    expect(arrows).toEqual([
      "Page --> User user",
      "Page --> Shop shop",
      "Page --> Cart cart",
    ]);
  });

  it("finds what a module declares global, but not what it keeps to itself", async () => {
    const { arrows } = await draw({
      "types/app.d.ts": `
        export {};
        interface Hidden { id: string }
        declare global {
          interface AppUser { id: string }
          namespace App { interface Locals { user: AppUser } }
        }`,
      "types/page.ts":
        "export interface Page { user: AppUser; locals: App.Locals; hidden: Hidden }",
    });
    expect(arrows).toEqual([
      "Locals --> AppUser user",
      "Page --> AppUser user",
      "Page --> Locals locals",
    ]);
  });

  it("takes a named re-export before a wildcard one", async () => {
    const { arrows } = await draw({
      "types/a.ts": "export interface User { a: string }",
      "types/b.ts": "export interface User { b: string }",
      "types/index.ts": `
        export * from "./a";
        export { User } from "./b";
        export * as Everything from "./a";`,
      "types/page.ts": `
        import type { User, Everything } from ".";
        export interface Page { user: User; other: Everything.User }`,
    });
    expect(arrows).toEqual([
      "Page --> User (b.ts) user",
      "Page --> User (a.ts) other",
    ]);
  });

  it("does not reach what a module keeps to itself through a re-export", async () => {
    const { arrows, summary } = await draw({
      "types/a.ts": `
        import type { Secret } from "./b";
        interface User { a: string }
        export interface Other { user: User }`,
      "types/b.ts": `
        interface Row { id: string }
        interface Secret { id: string }
        export interface User { b: string }
        export { Row as Account, Secret };
        export default interface Main { id: string }`,
      "types/index.ts": `
        export * from "./a";
        export * from "./b";
        export { default as Main } from "./b";`,
      // Without an export list, a declaration file exports everything it declares.
      "types/open.d.ts":
        "interface Open { id: string } export interface Also { id: string }",
      "types/closed.d.ts":
        "interface Closed { id: string } export interface Too { id: string } export {};",
      "types/page.ts": `
        import type { User, Account, Main, Row } from ".";
        import type { Open } from "./open";
        import type { Closed } from "./closed";
        export interface Page {
          user: User; account: Account; main: Main; row: Row; open: Open; closed: Closed;
        }`,
    });
    expect(arrows).toEqual([
      "Other --> User (a.ts) user",
      "Page --> User (b.ts) user",
      "Page --> Row account",
      "Page --> Main main",
      "Page --> Open open",
    ]);
    expect(summary).toContain("2 references");
  });

  it("finds types of a global namespace that several files add to", async () => {
    const { arrows } = await draw({
      "types/user.d.ts":
        "declare namespace App { interface User { id: string } namespace Deep { interface Leaf { id: string } } }",
      "types/team.d.ts":
        "declare namespace App { interface Team { user: User } }",
      "types/module.d.ts": `
        export {};
        declare global { namespace App { namespace Deep { interface Twig { leaf: Leaf; user: User } } } }
        declare namespace App { interface Local { team: Team } }`,
    });
    expect(arrows).toEqual([
      "Team --> User user",
      "Twig --> Leaf leaf",
      "Twig --> User user",
    ]);
  });

  it("finds a global interface that another file adds to, the nearest one first", async () => {
    const { arrows, mermaid, evidence } = await draw({
      "types/augment.d.ts":
        "export {}; declare global { interface User { name: string } } export interface Near { user: User }",
      "types/base.d.ts": "interface User { id: string }",
      "types/page.ts": "export interface Page { user: User; mode: Mode }",
      "apps/admin/types/env.d.ts":
        "interface Env { admin: string } type Mode = { a: string };",
      "apps/web/types/env.d.ts":
        "interface Env { web: string } type Mode = { b: string };",
      "apps/web/types/page.ts": "export interface Web { env: Env }",
    });
    expect(arrows).toEqual([
      "Near --> global.User (augment.d.ts) user",
      "Page --> User (base.d.ts) user",
      "Web --> Env (env.d.ts) env",
    ]);
    const env = / --> (c\d+) : env$/m.exec(mermaid)![1]!;
    expect(evidence[env]).toEqual(["apps/web/types/env.d.ts"]);
  });

  it("keeps types of one name in different namespaces apart", async () => {
    const { names, arrows, part } = await draw({
      "types/a.ts": `
        export namespace A { export interface User { a: string } export interface Team { user: User } }
        export namespace B { export interface User { b: string } }
        export namespace B { export interface User { more: string } }
        export interface Page { first: A.User; second: B.User; none: User }`,
      "types/other.ts": `
        import type { B } from "./a";
        import * as All from "./a";
        export interface Other { user: B.User; again: All.A.User }`,
    });
    expect(names.sort()).toEqual([
      "A.User (a.ts)",
      "B.User (a.ts)",
      "Other",
      "Page",
      "Team",
    ]);
    expect(arrows.sort()).toEqual([
      "Other --> A.User (a.ts) again",
      "Other --> B.User (a.ts) user",
      "Page --> A.User (a.ts) first",
      "Page --> B.User (a.ts) second",
      "Team --> A.User (a.ts) user",
    ]);
    expect(part("A.User (a.ts)").lines).toContain("Fields (1):");
    expect(part("B.User (a.ts)").lines).toContain("Fields (2):");
  });

  it("does not take an enum value for a type of the same name", async () => {
    const { arrows } = await draw({
      "types/a.ts": `
        export enum Kind { Text = "Text" }
        export class Text { value = "" }
        export interface TextDef { kind: Kind.Text }`,
    });
    expect(arrows).toEqual([]);
  });

  it("reads long chains of aliases and re-exports in a circle in reasonable time", async () => {
    const aliases = Array.from(
      { length: 2000 },
      (_, index) => `type A${index} = Partial<A${index + 1}>;`,
    );
    const circle = Array.from({ length: 12 }, (_, index) => index);
    const started = Date.now();
    const { summary, names } = await draw({
      "types/chain.ts": `${aliases.join("\n")}\ninterface A2000 { id: string }`,
      ...Object.fromEntries(
        circle.map((index) => [
          `types/c${index}.ts`,
          circle.map((other) => `export * from "./c${other}";`).join("\n"),
        ]),
      ),
      "types/page.ts": `
        import type { Missing } from "./c0";
        export interface Page { missing: Missing }`,
    });
    expect(Date.now() - started).toBeLessThan(5000);
    // Every alias in the chain leads to the interface.
    expect(summary).toContain(`${2002 - names.length} more types`);
    expect(summary).toContain("1 reference");
  }, 20_000);

  it("keeps a type's fields and methods in the panel when many types refer to it", async () => {
    const children = Array.from({ length: 100 }, (_, index) => `C${index}`);
    const { part } = await draw({
      "types/all.ts": [
        "export class Parent { id = 1; save() {} }",
        ...children.map((name) => `export class ${name} extends Parent {}`),
        `export interface Wide { ${children.map((name) => `f${name}: string`).join("; ")} }`,
      ].join("\n"),
    });
    const parent = part("Parent").lines;
    // The page keeps 80 lines.
    expect(parent.length).toBeLessThanOrEqual(80);
    expect(parent).toEqual(
      expect.arrayContaining([
        "Referred to by (100):",
        "… 85 more",
        "Fields (1):",
        "id",
        "Methods (1): save",
      ]),
    );
    const wide = part("Wide").lines;
    expect(wide).toHaveLength(80);
    expect(wide).toContain("Fields (100):");
    expect(wide.at(-1)).toMatch(/^… \d+ more$/);
  });

  it("draws relations of every type when there are too many to draw", async () => {
    const group = (prefix: string, length: number) => {
      const names = Array.from({ length }, (_, index) => `${prefix}${index}`);
      return names.map(
        (name) =>
          `export interface ${name} { ${names
            .filter((other) => other !== name)
            .map((other) => `${other.toLowerCase()}: ${other}`)
            .join("; ")} }`,
      );
    };
    const { names, arrows, summary } = await draw({
      "types/all.ts": [...group("Big", 12), ...group("Small", 8)].join("\n"),
    });
    expect(names).toHaveLength(20);
    expect(arrows).toHaveLength(MAX_RELATIONS);
    for (const name of names)
      expect(
        new Set(
          arrows
            .map((arrow) => arrow.split(" "))
            .filter(([from, , to]) => from === name || to === name)
            .map(([from, , to]) => (from === name ? to : from)),
        ).size,
      ).toBeGreaterThan(1);
    expect(summary).toContain(
      `${12 * 11 + 8 * 7 - MAX_RELATIONS} more relations`,
    );
  });

  it("keeps every count of what was left out within the stored summary", async () => {
    const long = "a-rather-long-folder-name/".repeat(4);
    const names = Array.from({ length: 30 }, (_, index) => `T${index}`);
    mocks.generateStructuredOutput.mockResolvedValue({
      output: {
        types: [
          { name: "Order", kind: "class", file: "models/order.py", fields: [] },
          { name: "Ghost", kind: "class", file: "models/order.py", fields: [] },
        ],
        relations: [],
      },
    });
    const files = {
      [`${long}types/all.ts`]: names
        .map(
          (name) =>
            `export interface ${name} { ${names.map((to) => `${to.toLowerCase()}: ${to}`).join("; ")} }`,
        )
        .join("\n"),
      [`${long}types/page.ts`]: `
        import type { Hidden } from "./hidden";
        export type Id = string;
        export interface Page { hidden: Hidden }`,
      [`${long}types/broken.ts`]: "export interface {{{",
      "models/order.py": "class Order: pass",
      "models/huge.py": `class Huge: pass\n${"#".repeat(150_001)}`,
    };
    const { summary } = await ready(
      build(
        files,
        {
          skipped: [{ path: "types/big.ts", reason: "too-large" }],
          treeTruncated: true,
        },
        [`${long}types/hidden.ts`],
      ),
      Object.keys(files),
    );
    expect(summary!.length).toBeLessThanOrEqual(600);
    for (const count of [
      /12 .*types/,
      /320 .*relations/,
      /1 file.* not .*parsed/,
      /1 reference/,
      /1 plain type/,
      /1 (of the types, fields and relations|listed by AI dropped)/,
      /1 .*not sent/,
      /1 .*not read/,
      /only part/,
    ])
      expect(summary).toMatch(count);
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
    expect(summary).toContain(`At most ${MAX_RELATIONS} relations are drawn; `);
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
    // The panel lists more of them.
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

  /** Types in a circle, each used by the next, so that every one is referred to. */
  const circle = (prefix: string, length: number) =>
    Array.from(
      { length },
      (_, index) =>
        `export interface ${prefix}${index} { next: ${prefix}${(index + 1) % length} }`,
    ).join("\n");

  it("draws a type that nothing refers to with the group it ties together", async () => {
    const { names, arrows } = await draw({
      "types/a.ts": circle("Used", 17),
      "types/b.ts": `
        export interface Budget { id: string }
        export interface Credit { id: string }
        export interface Visitor { id: string }
        export interface State { budget: Budget; credit: Credit; visitor: Visitor }`,
    });
    expect(names).toHaveLength(MAX_TYPES);
    expect(names).toContain("State");
    for (const name of names)
      expect(
        arrows.some((arrow) => arrow.split(" ").includes(name)),
        name,
      ).toBe(true);
  });

  it("draws types without relations only when places are left", async () => {
    const lone = "export interface Lone { a: string }";
    const full = await draw({ "types/all.ts": `${lone}\n${circle("T", 25)}` });
    expect(full.names).toHaveLength(MAX_TYPES);
    expect(full.names).not.toContain("Lone");
    const room = await draw({ "types/all.ts": `${lone}\n${circle("T", 5)}` });
    expect(room.names.at(-1)).toBe("Lone");
  });

  it("draws types that have only a name last, unless they tie others together", async () => {
    const errors = ["Denied", "Expired", "Missing", "Refused"];
    const files = {
      "types/errors.ts": [
        "export class BaseError {}",
        ...errors.map((name) => `export class ${name} extends BaseError {}`),
      ].join("\n"),
      "types/source.ts": `
        export interface Local { path: string }
        export interface Remote { url: string }
        export type Source = Local | Remote;`,
    };
    const full = await draw({ ...files, "types/all.ts": circle("T", 17) });
    expect(full.names).toHaveLength(MAX_TYPES);
    expect(full.names).toEqual(
      expect.arrayContaining(["Source", "Local", "Remote"]),
    );
    expect(full.names).not.toContain("BaseError");
    const room = await draw({ ...files, "types/all.ts": circle("T", 3) });
    expect(room.names.slice(-5).sort()).toEqual(["BaseError", ...errors]);
  });

  it("draws types that have no relations at all", async () => {
    const { names, arrows } = await draw({
      "types/all.ts":
        "export class Empty {}\nexport interface A { a: string }\nexport interface B { b: string }",
    });
    expect(names).toEqual(["A", "B", "Empty"]);
    expect(arrows).toEqual([]);
  });

  it("draws the same types whatever order the files come in", async () => {
    const files = Array.from(
      { length: 9 },
      (_, index) =>
        [
          `types/f${index}.ts`,
          `export interface Hub${index} { a: A${index}; b: B${index} }
           export interface A${index} { id: string }
           export interface B${index} { id: string }`,
        ] as const,
    );
    const one = await draw(Object.fromEntries(files));
    const other = await draw(Object.fromEntries([...files].reverse()));
    expect(one.names).toHaveLength(MAX_TYPES);
    expect(other.names).toEqual(one.names);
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

  const sent = async (files: Record<string, string>) => {
    mocks.generateStructuredOutput.mockResolvedValue({
      output: { types: [], relations: [] },
    });
    await build(files);
    const prompt = mocks.generateStructuredOutput.mock.calls[0]?.[0] as
      { userPrompt: string } | undefined;
    return [...(prompt?.userPrompt ?? "").matchAll(/^=== (.+) ===$/gm)].map(
      (match) => match[1],
    );
  };

  it("sends the files that declare the most types first, and passes over one that does not fit", async () => {
    expect(
      await sent({
        "app/models.py": "MODELS = ['a']\n\ndef type_of(value): ...",
        "app/one.py": `class One:\n    pass\n${"#".repeat(60_000)}`,
        "app/many.py": `class A: ...\nclass B: ...\nclass C: ...\n${"#".repeat(80_000)}`,
        "app/two.py": `class D: ...\nclass E: ...\n${"#".repeat(80_000)}`,
      }),
    ).toEqual(["app/many.py", "app/one.py"]);
  });

  it("makes no model call when no other file declares a type", async () => {
    expect(
      await sent({
        "app/models.py":
          '"""The\nclass that holds them, a\ntype of list."""\ntype = 1\nMODELS = []',
      }),
    ).toEqual([]);
    expect(mocks.generateStructuredOutput).not.toHaveBeenCalled();
  });

  it.each([
    ["py", "@dataclass\nclass User(Base):"],
    ["py", "  class Meta:"],
    ["go", "type User struct {"],
    ["go", "type (\n\tUser struct {"],
    ["rs", "pub(crate) struct User<T> {"],
    ["rs", "pub trait Store: Send {"],
    ["java", "public abstract class User extends Base {"],
    ["java", "public record User(String name) {"],
    ["java", "@Entity public class User\r\n{"],
    ["kt", "data class User("],
    ["kt", "sealed interface State"],
    ["cs", "[Table] public partial class User : Base"],
    ["swift", "public final class User {"],
    ["swift", "indirect enum Tree {"],
    ["rb", "class User < ApplicationRecord"],
    ["php", "final readonly class User implements Entity"],
    ["cpp", "template <typename T> class List {"],
    ["c", "typedef struct {"],
    ["scala", "case class User(name: String)"],
    ["ex", "defmodule User do"],
    ["graphql", "type User implements Node {"],
    ["proto", "message User {"],
  ])("knows a type declared in a .%s file: %s", async (extension, text) => {
    const path = `app/file.${extension}`;
    expect(await sent({ [path]: text })).toEqual([path]);
  });

  it("asks for the type files and the files the map cites", async () => {
    const readTargeted = vi.fn(async () => ({
      kind: "types" as const,
      files: [],
      skipped: [],
      treeTruncated: false,
    }));
    const make = (graph: unknown) =>
      classDiagram.build({
        map: { graph },
        github: { pathTypes: new Map() },
        readTargeted,
        signal: new AbortController().signal,
      } as unknown as Parameters<typeof classDiagram.build>[0]);
    await make({ nodes: [{ path: "app/service.py" }, { path: null }] });
    expect(readTargeted).toHaveBeenLastCalledWith("types", ["app/service.py"]);
    // A map made before maps kept their parts.
    await make(null);
    expect(readTargeted).toHaveBeenLastCalledWith("types", undefined);
  });

  it("is not available without type files, or when none declares a type with fields", async () => {
    expect(await build({})).toEqual({
      available: false,
      reason: "No files that may declare types were found.",
    });
    const plain = await build(
      { "types/id.ts": "export type Id = string;" },
      { skipped: [{ path: "types/big.ts", reason: "too-large" }] },
    );
    expect(plain).toMatchObject({ available: false });
    expect(plain).toHaveProperty(
      "reason",
      expect.stringContaining("1 more file not read."),
    );
  });
});
