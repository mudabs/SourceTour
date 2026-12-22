import "server-only";

import { parse, type parseExpression } from "@babel/parser";

/**
 * Reads XState machines (`createMachine`, `setup().createMachine` and v4's `Machine`) from a file's syntax tree; the
 * file is never run. Only what is written out is read: literals, and constants and enums of the same file. Anything
 * set another way, such as an imported state or a target worked out by code, is counted in `unread`, never guessed.
 */

export interface MachineState {
  name: string;
  /** Names from the machine down, without the machine itself. */
  path: string[];
  kind: "normal" | "parallel" | "final" | "history";
  initial: MachineState | null;
  children: MachineState[];
  /** Events it handles without leaving it. */
  stays: string[];
  file: string;
}

interface MachineTransition {
  from: MachineState;
  to: MachineState;
  label: string;
  file: string;
}

export interface Machine {
  /** The machine itself; its children are the states. */
  root: MachineState;
  transitions: MachineTransition[];
  /** Parts of the definition that are not written out in the file. */
  unread: number;
  /** The definition is passed through a helper function, which is not run and may change it. */
  wrapped: boolean;
}

/** Babel's expression type, without the extras the top-level result carries. */
type Expression = Extract<
  ReturnType<typeof parseExpression>,
  { type: "TSAsExpression" }
>["expression"];
type ObjectNode = Extract<Expression, { type: "ObjectExpression" }>;
type Value = { type: string };

/** A file can reuse one constant many times over, so what is read from it is bounded. */
const MAX_STATES_READ = 500;
const MAX_DEPTH = 20;

const MACHINE_CALL = /\b(?:createMachine|Machine)\s*[<(]/;

/** Whether the file seems to define a machine, checked before it is parsed. */
export function mentionsMachine({
  path,
  text,
}: {
  path: string;
  text: string;
}) {
  return /\.[cm]?[jt]sx?$/i.test(path) && MACHINE_CALL.test(text);
}

/** Every machine written in the file, in order. Throws when the file cannot be parsed. */
export function readMachines(file: string, text: string): Machine[] {
  const program = parse(text, {
    sourceType: "unambiguous",
    errorRecovery: true,
    plugins: [
      "typescript",
      "decorators-legacy",
      // In a .ts file `<T>` starts a type, not a tag.
      ...(/\.[cm]?ts$/i.test(file) ? [] : (["jsx"] as const)),
    ],
  }).program;

  const constants = new Map<string, Value>();
  for (const statement of program.body) {
    const declared =
      statement.type === "ExportNamedDeclaration"
        ? statement.declaration
        : statement;
    if (declared?.type === "TSEnumDeclaration") {
      constants.set(declared.id.name, declared);
    } else if (
      declared?.type === "VariableDeclaration" &&
      declared.kind === "const"
    ) {
      for (const { id, init } of declared.declarations)
        if (id.type === "Identifier" && init) constants.set(id.name, init);
    }
  }

  const machines: Machine[] = [];
  const variables = new Map<Value, string>();
  const pending: unknown[] = [program];
  while (pending.length) {
    const node = pending.pop();
    if (Array.isArray(node)) {
      for (let i = node.length - 1; i >= 0; i--) pending.push(node[i]);
      continue;
    }
    if (!node || typeof (node as Value).type !== "string") continue;
    const expression = node as Expression;
    if ((node as Value).type === "VariableDeclarator") {
      const { id, init } = node as {
        id: Value & { name?: string };
        init: Value | null;
      };
      if (init && id.name) variables.set(unwrap(init), id.name);
    }
    if (expression.type === "CallExpression" && isMachineCall(expression)) {
      const machine = new MachineReader(file, constants).read(
        expression.arguments[0],
        variables.get(expression),
      );
      if (machine) machines.push(machine);
    }
    const children = Object.entries(node)
      .filter(([key]) => key !== "loc" && !key.endsWith("Comments"))
      .map(([, value]) => value as unknown)
      .filter((value) => value && typeof value === "object");
    for (const child of children.reverse()) pending.push(child);
  }
  return machines;
}

function isMachineCall(
  call: Extract<Expression, { type: "CallExpression" }>,
): boolean {
  const { callee } = call;
  if (callee.type === "Identifier")
    return callee.name === "createMachine" || callee.name === "Machine";
  return (
    callee.type === "MemberExpression" &&
    callee.property.type === "Identifier" &&
    callee.property.name === "createMachine"
  );
}

/** The value inside `x as const`, `x satisfies T`, `<T>x` and `x!`. */
function unwrap(node: Value): Expression {
  let value = node as Expression;
  while (
    value.type === "TSAsExpression" ||
    value.type === "TSSatisfiesExpression" ||
    value.type === "TSTypeAssertion" ||
    value.type === "TSNonNullExpression"
  )
    value = value.expression;
  return value;
}

class MachineReader {
  private unread = 0;
  private states = 0;
  private readonly ids = new Map<string, MachineState>();
  private readonly parents = new Map<MachineState, MachineState>();
  private readonly configs = new Map<MachineState, Map<string, Value>>();

  constructor(
    private readonly file: string,
    private readonly constants: ReadonlyMap<string, Value>,
  ) {}

  read(argument: Value | undefined, variable?: string): Machine | null {
    let config = argument && this.resolve(argument);
    // `createMachine(withLogging(config))`: what is written out is the helper's argument.
    const wrapped = config?.type === "CallExpression";
    if (config?.type === "CallExpression")
      config = config.arguments[0] && this.resolve(config.arguments[0]);
    if (config?.type !== "ObjectExpression") return null;
    const written = this.entries(config).get("states");
    // `createMachine` is also the name of other libraries' functions; every XState machine worth drawing has states.
    if (!written || this.resolve(written).type !== "ObjectExpression")
      return null;
    this.unread = 0;
    const root = this.state("", config, null);
    root.name =
      this.string(this.configs.get(root)!.get("id")) ?? variable ?? "machine";
    if (!root.children.length) return null;
    const transitions = [...this.configs].flatMap(([state, entries]) =>
      this.transitions(state, entries),
    );
    return { root, transitions, unread: this.unread, wrapped };
  }

  /** Follows constants and enum or object members of this file to what they are set to. */
  private resolve(node: Value, depth = 0): Expression {
    const value = unwrap(node);
    if (depth > MAX_DEPTH) return value;
    if (value.type === "Identifier") {
      const constant = this.constants.get(value.name);
      return constant ? this.resolve(constant, depth + 1) : value;
    }
    if (value.type === "MemberExpression") {
      const owner = this.resolve(value.object, depth + 1) as Value;
      const key =
        !value.computed && value.property.type === "Identifier"
          ? value.property.name
          : value.property.type === "StringLiteral"
            ? value.property.value
            : null;
      if (key === null) return value;
      if (owner.type === "ObjectExpression") {
        const property = (owner as ObjectNode).properties.find(
          (item) =>
            item.type === "ObjectProperty" &&
            !item.computed &&
            keyName(item.key) === key,
        );
        if (property?.type === "ObjectProperty")
          return this.resolve(property.value, depth + 1);
      }
      if (owner.type === "TSEnumDeclaration") {
        const members = (
          owner as unknown as {
            members: { id: Value; initializer?: Value }[];
          }
        ).members;
        const member = members.find((item) => keyName(item.id) === key);
        // A numbered member goes by its name, which is what a reader knows it by.
        if (member)
          return member.initializer?.type === "StringLiteral"
            ? (member.initializer as Expression)
            : ({ type: "StringLiteral", value: key } as Expression);
      }
    }
    return value;
  }

  private string(node: Value | undefined): string | null {
    if (!node) return null;
    const value = this.resolve(node);
    if (value.type === "StringLiteral") return value.value;
    if (value.type === "NumericLiteral") return String(value.value);
    if (value.type === "TemplateLiteral" && !value.expressions.length)
      return value.quasis[0]?.value.cooked ?? null;
    return null;
  }

  /** An object's properties by name; a later one replaces an earlier one, as it does when the code runs. */
  private entries(object: ObjectNode, depth = 0): Map<string, Value> {
    const entries = new Map<string, Value>();
    for (const property of object.properties) {
      if (property.type === "SpreadElement") {
        const spread = this.resolve(property.argument);
        if (spread.type === "ObjectExpression" && depth < MAX_DEPTH)
          for (const [key, value] of this.entries(spread, depth + 1))
            entries.set(key, value);
        else this.unread += 1;
        continue;
      }
      const key = property.computed
        ? this.string(property.key)
        : keyName(property.key);
      if (key === null) this.unread += 1;
      else
        entries.set(
          key,
          property.type === "ObjectProperty" ? property.value : property,
        );
    }
    return entries;
  }

  private object(node: Value | undefined): Map<string, Value> | null {
    if (!node) return null;
    const value = this.resolve(node);
    if (value.type === "ObjectExpression") return this.entries(value);
    if (!isNothing(value)) this.unread += 1;
    return null;
  }

  private state(
    name: string,
    node: Value,
    parent: MachineState | null,
  ): MachineState {
    this.states += 1;
    const path = parent ? [...parent.path, name] : [];
    const entries = this.object(node) ?? new Map<string, Value>();
    const type = this.string(entries.get("type"));
    const state: MachineState = {
      name,
      path,
      kind:
        type === "parallel" || type === "final"
          ? type
          : type === "history" || entries.has("history")
            ? "history"
            : "normal",
      initial: null,
      children: [],
      stays: [],
      file: this.file,
    };
    if (parent) this.parents.set(state, parent);
    this.configs.set(state, entries);
    const id = this.string(entries.get("id"));
    if (id) this.ids.set(id, state);

    for (const [key, value] of this.object(entries.get("states")) ?? []) {
      if (path.length >= MAX_DEPTH || this.states >= MAX_STATES_READ)
        this.unread += 1;
      else state.children.push(this.state(key, value, state));
    }

    const initial = entries.get("initial");
    if (initial) {
      const value = this.resolve(initial);
      const target = this.string(
        value.type === "ObjectExpression"
          ? this.entries(value).get("target")
          : value,
      );
      state.initial =
        state.children.find((child) => child.name === target) ?? null;
      if (!state.initial) this.unread += 1;
    }
    return state;
  }

  private transitions(
    from: MachineState,
    entries: ReadonlyMap<string, Value>,
  ): MachineTransition[] {
    const found: MachineTransition[] = [];
    const add = (label: string, node: Value) =>
      this.transition(from, label, node, found);

    for (const [event, value] of this.object(entries.get("on")) ?? [])
      // v4 writes an eventless transition as the event "".
      add(event || "always", value);
    const always = entries.get("always");
    if (always) add("always", always);
    for (const [delay, value] of this.object(entries.get("after")) ?? [])
      add(`after ${delay}${/^\d+$/.test(delay) ? " ms" : ""}`, value);
    const onDone = entries.get("onDone");
    if (onDone) add("done", onDone);
    // Where a history state goes the first time, before there is any history.
    const target = from.kind === "history" ? entries.get("target") : undefined;
    if (target) add("default", target);

    const invoke = entries.get("invoke");
    for (const item of invoke ? this.items(invoke) : []) {
      const actor = this.object(item);
      if (!actor) continue;
      const source =
        this.named(actor.get("src")) ?? this.string(actor.get("id"));
      for (const [key, word] of [
        ["onDone", "done"],
        ["onError", "error"],
        ["onSnapshot", "update"],
      ] as const) {
        const value = actor.get(key);
        if (value) add(source ? `${word}: ${source}` : word, value);
      }
    }
    return found;
  }

  private transition(
    from: MachineState,
    event: string,
    node: Value,
    found: MachineTransition[],
  ) {
    for (const item of this.items(node)) {
      const value = this.resolve(item);
      if (isNothing(value)) continue;
      let targets: Value | undefined = value;
      let label = event;
      if (value.type === "ObjectExpression") {
        const entries = this.entries(value);
        targets = entries.get("target");
        const guard = entries.get("guard") ?? entries.get("cond");
        if (guard && !isNothing(this.resolve(guard)))
          label += ` [${this.named(guard) ?? "condition"}]`;
      }
      if (!targets || isNothing(this.resolve(targets))) {
        if (!from.stays.includes(label)) from.stays.push(label);
        continue;
      }
      for (const target of this.items(targets)) {
        const name = this.string(target);
        const to = name === null ? null : this.find(from, name);
        if (to) found.push({ from, to, label, file: this.file });
        else this.unread += 1;
      }
    }
  }

  private items(node: Value): Value[] {
    const value = this.resolve(node);
    if (value.type !== "ArrayExpression") return [value];
    return value.elements.filter((item) => item !== null);
  }

  /** What a guard or an invoked actor is called: its string, its object's `type`, or the constant it names. */
  private named(node: Value | undefined): string | null {
    if (!node) return null;
    const text = this.string(node);
    if (text !== null) return text;
    const written = unwrap(node);
    if (written.type === "Identifier") return written.name;
    const value = this.resolve(node);
    if (
      value.type === "CallExpression" &&
      value.callee.type === "Identifier" &&
      value.callee.name === "not"
    ) {
      const negated = this.named(value.arguments[0]);
      return negated && `not ${negated}`;
    }
    return value.type === "ObjectExpression"
      ? this.string(this.entries(value).get("type"))
      : null;
  }

  /** The state a target names, by XState's rules: `#id`, `.child`, or a sibling, each with a path below it. */
  private find(from: MachineState, target: string): MachineState | null {
    const below = (state: MachineState | undefined, path: string[]) => {
      let found = state;
      for (const name of path)
        found = found?.children.find((child) => child.name === name);
      return found ?? null;
    };
    if (target.startsWith("#")) {
      const [id, ...path] = target.slice(1).split(".");
      return this.ids.has(target.slice(1))
        ? this.ids.get(target.slice(1))!
        : below(this.ids.get(id!), path);
    }
    if (target.startsWith(".")) return below(from, target.slice(1).split("."));
    // The machine has no siblings; v4 looks among its own states.
    return below(this.parents.get(from) ?? from, target.split("."));
  }
}

function keyName(key: Value): string | null {
  const node = key as Expression;
  if (node.type === "Identifier") return node.name;
  if (node.type === "StringLiteral") return node.value;
  if (node.type === "NumericLiteral") return String(node.value);
  return null;
}

function isNothing(node: Value): boolean {
  return (
    node.type === "NullLiteral" ||
    (node.type === "Identifier" &&
      (node as Value & { name: string }).name === "undefined")
  );
}
