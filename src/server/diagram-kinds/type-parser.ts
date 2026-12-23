import "server-only";

import { parse } from "@babel/parser";

/**
 * Reads the classes, interfaces, enums and type aliases a TypeScript or JavaScript file declares, from its syntax
 * tree; the file is never run. Names a declaration uses are kept as written, with the file's imports, so that
 * `class-diagram.ts` can tell which declaration each one means.
 */

export interface TypeField {
  name: string;
  /** As written, on one line; empty when the file gives none. */
  type: string;
  optional: boolean;
  visibility: "+" | "-" | "#";
  /** What the source's comment on it says, on one line; empty when it has none. */
  note: string;
  /** Names of the types it uses. */
  refs: string[];
}

export interface ReadType {
  name: string;
  /** The blocks around it, outermost first: a namespace, `global`, or a module's name in quotes. */
  scope: string[];
  kind: "class" | "abstract class" | "interface" | "enum" | "type";
  file: string;
  fields: TypeField[];
  methods: string[];
  extends: string[];
  implements: string[];
  /** What a type alias is made of, besides its own fields. */
  builtFrom: string[];
  /** A type alias that is more than a list of fields, as written. */
  definition: string | null;
}

export interface TypeFile {
  types: ReadType[];
  /** Aliases of something without fields, such as `type Id = string`, unless they turn out to use a known type. */
  plain: ReadType[];
  /** What each imported name is called where it comes from; `*` is the whole module. */
  imports: Map<string, { name: string; from: string }>;
  /** `export { name as as } from "from"`; both are `*` for `export * from`. */
  reexports: { name: string; as: string; from: string }[];
  /** Exported under another name: `export default User`, `export { User as Person }`. */
  aliases: Map<string, string>;
  /** The names other files can import, besides re-exports. */
  exports: Set<string>;
  /** Without an import or export its declarations are global, as in many `.d.ts` files. */
  isModule: boolean;
}

/** `App.User` for a `User` in `namespace App`: what tells it from another `User` in the same file. */
export const qualifiedName = ({ scope, name }: ReadType) =>
  [...scope, name].join(".");

/** The parts of Babel's nodes read here. */
interface Node {
  type: string;
  start: number;
  end: number;
  [key: string]: unknown;
}

const MAX_TYPE_TEXT = 200;
const MAX_NOTE = 140;

export const isTypeScriptOrJavaScript = (path: string) =>
  /\.[cm]?[jt]sx?$/i.test(path);

/** Throws when the file cannot be parsed. */
export function readTypes(file: string, text: string): TypeFile {
  const isDeclarationFile = /\.d\.[cm]?ts$/i.test(file);
  const program = parse(text, {
    sourceType: "unambiguous",
    errorRecovery: true,
    plugins: [
      ["typescript", { dts: isDeclarationFile }],
      "decorators-legacy",
      // In a .ts file `<T>` starts a type, not a tag.
      ...(/\.[cm]?ts$/i.test(file) ? [] : (["jsx"] as const)),
    ],
  }).program as unknown as { body: Node[] };

  const found: TypeFile = {
    types: [],
    plain: [],
    imports: new Map(),
    reexports: [],
    aliases: new Map(),
    exports: new Set(),
    isModule: false,
  };
  const written = (node: Node) =>
    text
      .slice(node.start, Math.min(node.end, node.start + 4 * MAX_TYPE_TEXT))
      .replace(/\s+/g, " ")
      .slice(0, MAX_TYPE_TEXT);

  const add = (type: ReadType) => {
    // Interfaces of one name in one file and block are one interface.
    const name = qualifiedName(type);
    const same = found.types.find((other) => qualifiedName(other) === name);
    if (!same) {
      found.types.push(type);
      return;
    }
    same.fields.push(...type.fields);
    same.methods.push(...type.methods);
    same.extends.push(...type.extends);
    same.implements.push(...type.implements);
  };

  const declare = (node: Node, scope: string[], fallback?: string) => {
    const name = (node.id as Node | null)?.name ?? fallback;
    if (typeof name !== "string") return;
    const own = new Set(
      (
        (node.typeParameters as { params?: Node[] } | null)?.params ?? []
      ).flatMap((parameter) => nameOf(parameter.name) ?? []),
    );
    const refs = (value: unknown) =>
      [...new Set(typeNames(value))].filter((ref) => !own.has(ref));
    const type: ReadType = {
      name,
      scope,
      kind: "type",
      file,
      fields: [],
      methods: [],
      extends: [],
      implements: [],
      builtFrom: [],
      definition: null,
    };
    const field = (
      key: unknown,
      annotation: unknown,
      member: Node,
    ): TypeField | null => {
      const fieldName = nameOf(key);
      if (
        !fieldName ||
        (member.computed && (key as Node).type === "Identifier")
      )
        return null;
      const value = (annotation as { typeAnnotation?: Node } | null)
        ?.typeAnnotation;
      return {
        name: fieldName,
        type: value ? written(value) : "",
        optional: member.optional === true,
        visibility:
          member.accessibility === "private" ||
          (key as Node).type === "PrivateName"
            ? "-"
            : member.accessibility === "protected"
              ? "#"
              : "+",
        note: noteOn(member, text),
        refs: refs(value),
      };
    };
    const members = (list: Node[]) => {
      for (const member of list) {
        const { key } = member;
        if (
          member.type === "TSPropertySignature" ||
          member.type === "ClassProperty" ||
          member.type === "ClassPrivateProperty" ||
          member.type === "ClassAccessorProperty"
        ) {
          const read = field(key, member.typeAnnotation, member);
          if (read) type.fields.push(read);
        } else if (member.type === "TSIndexSignature") {
          // `[key: string]: unknown` accepts any other field.
          const parameter = (member.parameters as Node[])[0];
          const value = (
            member.typeAnnotation as { typeAnnotation: Node } | null
          )?.typeAnnotation;
          const keyType = (
            parameter?.typeAnnotation as { typeAnnotation: Node } | null
          )?.typeAnnotation;
          type.fields.push({
            name: `[${nameOf(parameter) ?? "key"}]`,
            type: value ? written(value) : "",
            optional: false,
            visibility: "+",
            note:
              noteOn(member, text) ||
              `any ${keyType ? written(keyType) : "other"} key`,
            refs: refs(value),
          });
        } else if (member.kind === "constructor") {
          // `constructor(private users: Users)` declares a field.
          for (const parameter of (member.params as Node[] | undefined) ?? []) {
            if (parameter.type !== "TSParameterProperty") continue;
            let target = parameter.parameter as Node;
            if (target.type === "AssignmentPattern")
              target = target.left as Node;
            const read = field(target, target.typeAnnotation, {
              ...parameter,
              optional: target.optional,
            });
            if (read) type.fields.push(read);
          }
        } else if (
          member.type === "TSMethodSignature" ||
          member.type === "ClassMethod" ||
          member.type === "ClassPrivateMethod" ||
          member.type === "TSDeclareMethod"
        ) {
          const method = member.computed ? null : nameOf(key);
          // Overloads and a getter with its setter are one name.
          if (method && !type.methods.includes(method))
            type.methods.push(method);
        }
      }
    };

    if (node.type.startsWith("Class")) {
      type.kind = node.abstract ? "abstract class" : "class";
      const parent = node.superClass as Node | null;
      if (parent) type.extends.push(nameOf(parent) ?? written(parent));
      type.implements = heritage(node.implements);
      members((node.body as { body: Node[] }).body);
    } else if (node.type === "TSInterfaceDeclaration") {
      type.kind = "interface";
      type.extends = heritage(node.extends);
      members((node.body as { body: Node[] }).body);
    } else if (node.type === "TSEnumDeclaration") {
      type.kind = "enum";
      type.fields = (node.members as Node[]).flatMap((member) => {
        const value = nameOf(member.id);
        return value
          ? {
              name: value,
              type: "",
              optional: false,
              visibility: "+" as const,
              note: noteOn(member, text),
              refs: [],
            }
          : [];
      });
    } else {
      const value = unwrap(node.typeAnnotation as Node);
      const pieces = intersected(value);
      const rest = pieces.filter((piece) => piece.type !== "TSTypeLiteral");
      for (const piece of pieces)
        if (piece.type === "TSTypeLiteral") members(piece.members as Node[]);
      type.builtFrom = refs(rest);
      if (rest.length) type.definition = written(value);
      if (rest.length === pieces.length && !holdsFields(value)) {
        found.plain.push(type);
        return;
      }
    }
    add(type);
  };

  const visit = (body: Node[], scope: string[]) => {
    for (const statement of body) {
      if (!scope.length && /^(?:Import|Export|TSExport)/.test(statement.type))
        found.isModule = true;
      if (statement.type === "ImportDeclaration") {
        const from = (statement.source as { value: string }).value;
        for (const specifier of statement.specifiers as Node[])
          found.imports.set((specifier.local as { name: string }).name, {
            name:
              specifier.type === "ImportDefaultSpecifier"
                ? "default"
                : specifier.type === "ImportNamespaceSpecifier"
                  ? "*"
                  : (nameOf(specifier.imported) ?? "default"),
            from,
          });
        continue;
      }
      if (statement.type === "ExportAllDeclaration") {
        const from = (statement.source as { value: string }).value;
        found.reexports.push({ name: "*", as: "*", from });
        continue;
      }
      if (statement.type === "ExportNamedDeclaration") {
        const from = (statement.source as { value: string } | null)?.value;
        for (const specifier of statement.specifiers as Node[]) {
          const as = nameOf(specifier.exported);
          const name =
            specifier.type === "ExportNamespaceSpecifier"
              ? "*"
              : nameOf(specifier.local);
          if (!name || !as) continue;
          if (from) {
            found.reexports.push({ name, as, from });
            continue;
          }
          if (!scope.length) found.exports.add(as);
          if (name !== as) found.aliases.set(as, name);
        }
      }
      const isDefault = statement.type === "ExportDefaultDeclaration";
      const declared =
        isDefault || statement.type === "ExportNamedDeclaration"
          ? (statement.declaration as Node | null)
          : statement;
      if (!declared) continue;
      if (isDefault) {
        const name = nameOf(declared.id) ?? nameOf(declared);
        if (name && name !== "default") found.aliases.set("default", name);
        found.exports.add("default");
      } else if (declared !== statement && !scope.length) {
        const name = nameOf(declared.id);
        if (name) found.exports.add(name.split(".")[0]!);
      }
      if (
        declared.type === "ClassDeclaration" ||
        declared.type === "TSInterfaceDeclaration" ||
        declared.type === "TSEnumDeclaration" ||
        declared.type === "TSTypeAliasDeclaration"
      )
        declare(declared, scope, isDefault ? "default" : undefined);
      else if (declared.type === "TSModuleDeclaration") {
        // `declare module "x" { … }`, `declare global { … }` and `namespace A.B { … }`.
        const blocks = [...scope];
        let inner: Node | null = declared;
        while (inner?.type === "TSModuleDeclaration") {
          const id = inner.id as Node;
          const name = nameOf(id) ?? "";
          blocks.push(
            ...(id.type === "StringLiteral"
              ? [JSON.stringify(name)]
              : name.split(".")),
          );
          inner = inner.body as Node | null;
        }
        if (inner) visit(inner.body as Node[], blocks);
      }
    }
  };
  visit(program.body, []);
  // Without an export list or assignment, a declaration file exports all it declares.
  const exportsAll =
    isDeclarationFile &&
    !program.body.some(
      ({ type, declaration }) =>
        type === "ExportAllDeclaration" ||
        type === "TSExportAssignment" ||
        (type === "ExportNamedDeclaration" && !declaration) ||
        (type === "ExportDefaultDeclaration" &&
          !(declaration as Node).type.endsWith("Declaration")),
    );
  if (exportsAll)
    for (const { scope, name } of [...found.types, ...found.plain])
      found.exports.add(scope[0] ?? name);
  return found;
}

/**
 * The comment on a member: the lines right above it, or the one after it on its own line. A comment after the member
 * before, or set apart by a blank line, is about something else.
 */
function noteOn(member: Node, text: string): string {
  const above: string[] = [];
  let next = member.start;
  for (const comment of [
    ...((member.leadingComments as Node[] | undefined) ?? []),
  ].reverse()) {
    const line = text.slice(
      text.lastIndexOf("\n", comment.start - 1) + 1,
      comment.start,
    );
    if (line.trim() || text.slice(comment.end, next).split("\n").length > 2)
      break;
    above.unshift(comment.value as string);
    next = comment.start;
  }
  const after = ((member.trailingComments as Node[] | undefined) ?? []).find(
    ({ start }) =>
      start >= member.end && !text.slice(member.end, start).includes("\n"),
  );
  const note = (above.length ? above : [(after?.value as string) ?? ""])
    .join("\n")
    .replace(/^\s*\*+/gm, "")
    .replace(/\s+/g, " ")
    .trim();
  return note.length > MAX_NOTE
    ? `${note.slice(0, MAX_NOTE - 1).trim()}…`
    : note;
}

/** An identifier, a string or number key, a `#private` name or a dotted name, as text. */
function nameOf(node: unknown): string | null {
  if (typeof node === "string") return node;
  const value = node as Node | null | undefined;
  switch (value?.type) {
    case "Identifier":
      return value.name as string;
    case "StringLiteral":
    case "NumericLiteral":
      return String(value.value);
    case "PrivateName":
      return `#${nameOf(value.id)}`;
    case "TSQualifiedName":
      return `${nameOf(value.left)}.${nameOf(value.right)}`;
    case "MemberExpression": {
      const object = nameOf(value.object);
      return object && !value.computed
        ? `${object}.${nameOf(value.property)}`
        : null;
    }
    default:
      return null;
  }
}

/** The names in an `extends` or `implements` list. */
function heritage(list: unknown): string[] {
  return ((list as Node[] | null | undefined) ?? []).flatMap(
    (item) => nameOf(item.expression) ?? [],
  );
}

function unwrap(node: Node): Node {
  return node.type === "TSParenthesizedType"
    ? unwrap(node.typeAnnotation as Node)
    : node;
}

/** The parts of `A & B`. `Readonly<…>` has the fields of what is in it. */
function intersected(node: Node): Node[] {
  const value = unwrap(node);
  if (value.type === "TSIntersectionType")
    return (value.types as Node[]).flatMap(intersected);
  const inner =
    value.type === "TSTypeReference" && nameOf(value.typeName) === "Readonly"
      ? (value.typeParameters as { params: Node[] } | null)?.params[0]
      : undefined;
  return inner ? intersected(inner) : [value];
}

/** Whether the type lists fields itself, as each part of `{ a: string } | { b: string }` does. */
function holdsFields(node: Node): boolean {
  const value = unwrap(node);
  return value.type === "TSTypeLiteral"
    ? (value.members as Node[]).length > 0
    : (value.type === "TSUnionType" || value.type === "TSIntersectionType") &&
        (value.types as Node[]).some(holdsFields);
}

/** Every type name used in a type. What a function takes and returns is not what the value holds, so it is skipped. */
function typeNames(node: unknown): string[] {
  if (Array.isArray(node)) return node.flatMap(typeNames);
  const value = node as Node | null | undefined;
  if (!value || typeof value !== "object") return [];
  if (
    value.type === "TSFunctionType" ||
    value.type === "TSConstructorType" ||
    value.type === "TSMethodSignature" ||
    value.type === "TSTypeQuery"
  )
    return [];
  const name = value.type === "TSTypeReference" ? nameOf(value.typeName) : null;
  return [
    ...(name ? [name] : []),
    ...Object.entries(value)
      .filter(([key]) => key !== "loc" && !key.endsWith("Comments"))
      .flatMap(([, child]) =>
        child && typeof child === "object" ? typeNames(child) : [],
      ),
  ];
}
