import type {
  Attribute,
  AttributeArgument,
  BlockAttribute,
  Field,
  Model,
  View,
} from "@mrleebo/prisma-ast";
import { entityKey, type SchemaDraft } from "./schema-model";

/**
 * Prisma schemas, read with @mrleebo/prisma-ast. All files are read before any relation is matched, since a
 * schema may be split across files. A relation is drawn from the side that states `fields` and `references`;
 * a list on both sides with no such side is Prisma's implicit many-to-many.
 */

type Block = (Model | View) & { file: string };
/** A field attribute (`@relation`) or a block attribute (`@@id`). */
type AnyAttribute = Attribute | BlockAttribute;

const unquote = (value: string) =>
  value.startsWith('"') && value.endsWith('"') ? value.slice(1, -1) : value;

function argList(attribute: AnyAttribute | undefined): AttributeArgument[] {
  return attribute?.args ?? [];
}

/** A positional string argument, such as `@@map("users")` or the name in `@relation("Reports")`. */
function positional(attribute: AnyAttribute | undefined): string | null {
  for (const { value } of argList(attribute)) {
    if (typeof value === "string") return unquote(value);
  }
  return null;
}

/** A named argument: `name: "x"` gives the string, `fields: [a, b]` the list. */
function named(
  attribute: AnyAttribute | undefined,
  key: string,
): string | string[] | null {
  for (const { value } of argList(attribute)) {
    if (
      typeof value === "object" &&
      value !== null &&
      "type" in value &&
      value.type === "keyValue" &&
      value.key === key
    ) {
      const inner = value.value;
      if (typeof inner === "string") return unquote(inner);
      if (
        typeof inner === "object" &&
        inner !== null &&
        "type" in inner &&
        inner.type === "array"
      ) {
        return (inner.args ?? []).filter(
          (item): item is string => typeof item === "string",
        );
      }
    }
  }
  return null;
}

/** The field list of `@@id([a, b])` or `@@unique([a, b])`, or `fields:` when named. */
function fieldList(attribute: AnyAttribute): string[] {
  const fields = named(attribute, "fields");
  if (Array.isArray(fields)) return fields;
  for (const { value } of argList(attribute)) {
    if (
      typeof value === "object" &&
      value !== null &&
      "type" in value &&
      value.type === "array"
    ) {
      return (value.args ?? []).filter(
        (item): item is string => typeof item === "string",
      );
    }
  }
  return [];
}

const attributes = (block: Model | View) =>
  block.properties.filter(
    (property): property is BlockAttribute => property.type === "attribute",
  );
const fieldsOf = (block: Model | View) =>
  block.properties.filter(
    (property): property is Field => property.type === "field",
  );
const has = (field: Field, name: string) =>
  field.attributes?.find((attribute) => attribute.name === name);

function typeName(field: Field): string {
  const type = field.fieldType;
  return typeof type === "string" ? type : type.name;
}

/** Reads every Prisma file into the draft; a file that does not parse is noted and skipped. */
export async function readPrismaFiles(
  draft: SchemaDraft,
  files: { path: string; text: string }[],
): Promise<{ read: string[]; failed: string[] }> {
  const { getSchema } = await import("@mrleebo/prisma-ast");
  const blocks: Block[] = [];
  const read: string[] = [];
  const failed: string[] = [];
  for (const { path, text } of files) {
    try {
      for (const block of getSchema(text).list) {
        if (block.type === "model" || block.type === "view")
          blocks.push({ ...block, file: path });
      }
      read.push(path);
    } catch {
      failed.push(path);
    }
  }

  const byName = new Map(blocks.map((block) => [block.name, block]));
  const keyOf = (block: Block) =>
    entityKey(
      positional(attributes(block).find((a) => a.name === "schema")),
      block.name,
    );

  for (const block of blocks) {
    const blockAttributes = attributes(block);
    const map = positional(blockAttributes.find((a) => a.name === "map"));
    const schema = positional(blockAttributes.find((a) => a.name === "schema"));
    const scalars = fieldsOf(block).filter(
      (field) => !byName.has(typeName(field)),
    );
    const compositeId = blockAttributes.find((a) => a.name === "id");
    const notes: string[] = [];
    if (block.type === "view") notes.push("A database view.");
    if (map) notes.push(`Table: ${map}`);
    draft.entities.set(keyOf(block), {
      name: block.name,
      schema,
      fields: scalars.map((field) => ({
        name: field.name,
        type: `${typeName(field)}${field.array ? "[]" : ""}`,
        nullable: Boolean(field.optional),
      })),
      primaryKey: compositeId
        ? fieldList(compositeId)
        : scalars
            .filter((field) => has(field, "id"))
            .map((field) => field.name),
      primaryKeyName: null,
      unique: [
        ...scalars
          .filter((field) => has(field, "unique"))
          .map((field) => ({ name: null, fields: [field.name] })),
        ...blockAttributes
          .filter((attribute) => attribute.name === "unique")
          .map((attribute) => ({
            name: (named(attribute, "name") as string | null) ?? null,
            fields: fieldList(attribute),
          })),
      ],
      file: block.file,
      source: "prisma",
      notes,
    });
  }

  const implicit = new Set<string>();
  for (const block of blocks) {
    for (const field of fieldsOf(block)) {
      const target = byName.get(typeName(field));
      if (!target) continue;
      const relation = has(field, "relation");
      const relationName =
        positional(relation) ?? (named(relation, "name") as string | null);
      const fields = named(relation, "fields");
      const references = named(relation, "references");
      if (Array.isArray(fields) && fields.length > 0) {
        draft.foreignKeys.push({
          name: relationName,
          from: keyOf(block),
          fields,
          to: {
            schema: positional(
              attributes(target).find((a) => a.name === "schema"),
            ),
            name: target.name,
          },
          references: Array.isArray(references) ? references : [],
          label: field.name,
          file: block.file,
        });
        continue;
      }
      if (!field.array) continue;
      // A list with no foreign key: many-to-many only when the other side is a list with no foreign key too.
      const other = fieldsOf(target).find((candidate) => {
        if (candidate === field || typeName(candidate) !== block.name)
          return false;
        const otherRelation = has(candidate, "relation");
        const otherName =
          positional(otherRelation) ??
          (named(otherRelation, "name") as string | null);
        return (
          candidate.array &&
          otherName === relationName &&
          !named(otherRelation, "fields")
        );
      });
      if (!other) continue;
      const pair = [
        `${block.name}.${field.name}`,
        `${target.name}.${other.name}`,
      ]
        .sort()
        .join("|");
      if (implicit.has(pair)) continue;
      implicit.add(pair);
      draft.manyToMany.push({
        a: keyOf(block),
        b: keyOf(target),
        label: relationName ?? field.name,
        file: block.file,
      });
    }
  }
  return { read, failed };
}
