import "server-only";

import {
  MIGRATION,
  type TargetedFiles,
} from "~/server/generate/targeted-files";
import type { DiagramKindPart } from "~/features/diagram/kinds";
import { readOrmFiles } from "./erd-model";
import type { DiagramKindBuild, DiagramKindDefinition } from "./kinds";
import { keepUnderscores, plainLabel } from "./mermaid-text";
import { readPrismaFiles } from "./prisma-schema";
import {
  displayName,
  resolveSchema,
  SchemaDraft,
  type Cardinality,
  type ResolvedSchema,
  type SchemaEntity,
} from "./schema-model";
import { readSqlFile } from "./sql-schema";

/** More tables than this stop being readable; the summary says when some were left out. */
export const MAX_ENTITIES = 40;
/** Fields drawn per table, keys first; the panel lists them all. */
export const MAX_DRAWN_FIELDS = 12;
const MAX_PART_LINES = 80;

/** ORM model files read by a model into the same draft, or null when there were none worth sending. */
export type ReadModelFiles = (
  files: { path: string; text: string }[],
) => Promise<{
  model: string;
  draft: SchemaDraft;
  /** Entities and relationships the files did not back up. */
  dropped: number;
  /** Files left out of the call to keep it a readable size. */
  notSent: number;
} | null>;

const SNAPSHOT = /(?:^|\/)(?:schema|structure)\.sql$/i;
const fileName = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function names(paths: string[]): string {
  return paths.length > 3
    ? `${paths.slice(0, 3).join(", ")} and ${paths.length - 3} more`
    : paths.join(", ");
}

/**
 * A field name or type as one ER attribute token. Mermaid's ER grammar takes letters, digits, `_`, `-`, `[]` and
 * `()` after a leading letter or `_`, and reads PK, FK and UK as keys in any case, so those names get a trailing `_`.
 */
export function erToken(text: string): string {
  let token = text
    .trim()
    .replace(/\s+/g, "_")
    .replace(/[^\w\-[\]()]/g, "_")
    .slice(0, 40);
  if (!/^[A-Za-z_]/.test(token)) token = `_${token}`;
  if (/^(?:pk|fk|uk)$/i.test(token)) token = `${token}_`;
  return token;
}

const LEFT: Record<Cardinality, string> = {
  one: "||",
  "zero-or-one": "|o",
  "zero-or-many": "}o",
};
const RIGHT: Record<Cardinality, string> = {
  one: "||",
  "zero-or-one": "o|",
  "zero-or-many": "o{",
};
const SAY: Record<Cardinality, string> = {
  one: "exactly one",
  "zero-or-one": "zero or one",
  "zero-or-many": "zero or more",
};

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Draws the resolved schema as a Mermaid ER diagram, with what the panel shows for each table. */
function drawSchema(schema: ResolvedSchema, model: string | null) {
  const keys = [...schema.entities.keys()].slice(0, MAX_ENTITIES);
  const ids = new Map(keys.map((key, index) => [key, `e${index}`]));
  const lines = ["erDiagram"];
  const evidence: Record<string, string[]> = {};
  const parts: Record<string, DiagramKindPart> = {};

  for (const key of keys) {
    const entity = schema.entities.get(key)!;
    const id = ids.get(key)!;
    const foreign = schema.foreignKeyFields.get(key) ?? new Set<string>();
    const keyOf = (name: string) =>
      [
        entity.primaryKey.some((field) => same(field, name)) && "PK",
        foreign.has(name.toLowerCase()) && "FK",
        entity.unique.some(
          (set) => set.fields.length === 1 && same(set.fields[0]!, name),
        ) && "UK",
      ].filter((mark): mark is string => Boolean(mark));
    const drawn = [...entity.fields]
      .sort(
        (a, b) =>
          Number(keyOf(b.name).length > 0) - Number(keyOf(a.name).length > 0),
      )
      .slice(0, MAX_DRAWN_FIELDS);
    const label = keepUnderscores(plainLabel(displayName(entity)));
    if (drawn.length === 0) {
      lines.push(`  ${id}["${label}"]`);
    } else {
      lines.push(`  ${id}["${label}"] {`);
      for (const field of drawn) {
        const marks = keyOf(field.name);
        lines.push(
          `    ${keepUnderscores(`${erToken(field.type || "field")} ${erToken(field.name)}`)}${marks.length ? ` ${marks.join(", ")}` : ""}`,
        );
      }
      lines.push("  }");
    }
    evidence[id] = [entity.file];
    parts[id] = {
      title: displayName(entity),
      lines: describe(schema, key, entity, keyOf, model),
    };
  }

  let relations = 0;
  for (const relation of schema.relations) {
    const parent = ids.get(relation.parent);
    const child = ids.get(relation.child);
    if (!parent || !child) continue;
    const id = `r${relations++}`;
    lines.push(
      `  ${parent} ${LEFT[relation.parentEnd]}--${RIGHT[relation.childEnd]} ${child} : "${keepUnderscores(plainLabel(relation.label))}"`,
    );
    evidence[id] = [relation.file];
  }
  return { mermaid: lines.join("\n"), evidence, parts, relations };
}

function describe(
  schema: ResolvedSchema,
  key: string,
  entity: SchemaEntity,
  keyOf: (name: string) => string[],
  model: string | null,
): string[] {
  const out: string[] = [
    entity.source === "model"
      ? `Read by ${model ?? "a model"} from ${entity.file}; check it against the file.`
      : `Parsed from ${entity.file}.`,
    ...entity.notes,
  ];
  if (entity.primaryKey.length > 1)
    out.push(`Primary key: ${entity.primaryKey.join(", ")}`);
  for (const set of entity.unique) {
    if (set.fields.length > 1)
      out.push(`Unique together: ${set.fields.join(", ")}`);
  }
  out.push(`Fields (${entity.fields.length}):`);
  for (const field of entity.fields) {
    const marks = keyOf(field.name);
    out.push(
      `${field.name}: ${field.type || "no type given"}${field.nullable ? ", nullable" : ""}${marks.length ? ` (${marks.join(", ")})` : ""}`,
    );
  }
  const related = schema.relations.filter(
    (relation) => relation.parent === key || relation.child === key,
  );
  if (related.length) out.push("Relationships:");
  for (const relation of related) {
    const parent = schema.entities.get(relation.parent)!;
    const child = schema.entities.get(relation.child)!;
    out.push(
      `${SAY[relation.childEnd]} ${displayName(child)} per ${displayName(parent)}, ${SAY[relation.parentEnd]} ${displayName(parent)} per ${displayName(child)} (${relation.label}${relation.fields.length ? `: ${relation.fields.join(", ")}` : ""})`,
    );
  }
  return out.slice(0, MAX_PART_LINES);
}

/**
 * The data model, from the schema files the targeted reader read. A Prisma schema wins over SQL, which would
 * describe the same database; a full SQL schema (`schema.sql`, `structure.sql`) wins over migrations, which are
 * otherwise replayed oldest first. ORM model files go to a model only when no schema file was parsed.
 */
export async function buildErd(params: {
  read: TargetedFiles;
  readModelFiles?: ReadModelFiles;
}): Promise<DiagramKindBuild> {
  const { read, readModelFiles } = params;
  if (read.files.length === 0) {
    return {
      available: false,
      reason: read.skipped.length
        ? `${read.skipped.length} schema files were found, but none could be read.`
        : "No schema, migration or ORM model files were found.",
    };
  }

  const prisma = read.files.filter(({ path }) => /\.prisma$/i.test(path));
  const sql = read.files.filter(({ path }) => /\.sql$/i.test(path));
  const orm = read.files.filter(
    (file) => !prisma.includes(file) && !sql.includes(file),
  );
  const snapshots = sql.filter(({ path }) => SNAPSHOT.test(path));
  const migrations = sql
    .filter(({ path }) => !SNAPSHOT.test(path) && MIGRATION.test(path))
    .sort((a, b) => compare(a.path, b.path));
  const otherSql = sql.filter(
    (file) => !snapshots.includes(file) && !migrations.includes(file),
  );

  const draft = new SchemaDraft();
  const notes: string[] = [];
  let parsed: string[] = [];
  let failed: string[] = [];
  let model: string | null = null;
  let source = "";

  if (prisma.length) {
    ({ read: parsed, failed } = await readPrismaFiles(draft, prisma));
    source = "Prisma";
    if (sql.length)
      notes.push(
        `${sql.length} SQL ${sql.length === 1 ? "file is" : "files are"} not drawn; the Prisma schema describes the same database.`,
      );
  } else if (sql.length) {
    const used = snapshots.length
      ? [...snapshots, ...otherSql]
      : [...migrations, ...otherSql];
    for (const { path, text } of used) readSqlFile(draft, path, text);
    parsed = used.map(({ path }) => path);
    source = "SQL";
    if (snapshots.length && migrations.length)
      notes.push(
        `${migrations.length} ${migrations.length === 1 ? "migration is" : "migrations are"} not replayed; ${names(snapshots.map(({ path }) => fileName(path)))} is the whole schema.`,
      );
    const unreadMigrations = read.skipped.filter(
      ({ path }) => MIGRATION.test(path) && /\.sql$/i.test(path),
    );
    if (!snapshots.length && unreadMigrations.length)
      notes.push(
        `${unreadMigrations.length} older ${unreadMigrations.length === 1 ? "migration was not read, so tables it" : "migrations were not read, so tables they"} created may be missing.`,
      );
  }

  if (draft.entities.size === 0 && orm.length && readModelFiles) {
    const reading = await readModelFiles(orm);
    if (reading) {
      for (const [key, entity] of reading.draft.entities)
        draft.entities.set(key, entity);
      draft.foreignKeys.push(...reading.draft.foreignKeys);
      draft.manyToMany.push(...reading.draft.manyToMany);
      model = reading.model;
      parsed = orm.map(({ path }) => path);
      source = "ORM model";
      notes.push(
        `Read by ${reading.model} from ORM model files, so check it against them.`,
      );
      if (reading.dropped)
        notes.push(
          `${reading.dropped} ${reading.dropped === 1 ? "part it listed was" : "parts it listed were"} dropped: the cited file did not name ${reading.dropped === 1 ? "it" : "them"}.`,
        );
      if (reading.notSent)
        notes.push(
          `${reading.notSent} model ${reading.notSent === 1 ? "file was" : "files were"} not sent, to keep the call small.`,
        );
    }
  } else if (orm.length && draft.entities.size) {
    notes.push(
      `${orm.length} ORM model ${orm.length === 1 ? "file is" : "files are"} not read; the parsed schema is used.`,
    );
  }

  const schema = resolveSchema(draft);
  const fileNotes = [...schema.notes.entries()].map(
    ([file, list]) => `In ${file}, ${[...list].join("; ")}.`,
  );
  const tail = [
    failed.length ? `Could not parse ${names(failed)}.` : "",
    ...notes,
    ...fileNotes,
    read.skipped.length &&
    !notes.some((note) => note.includes("older migration"))
      ? `${read.skipped.length} more schema ${read.skipped.length === 1 ? "file was" : "files were"} not read.`
      : "",
    read.treeTruncated
      ? "GitHub listed only part of the repository, so some files may be missing."
      : "",
  ].filter(Boolean);

  if (schema.entities.size === 0) {
    return {
      available: false,
      reason: [
        `${read.files.length} schema ${read.files.length === 1 ? "file was" : "files were"} read, but no table or model was found in ${parsed.length || failed.length ? "them" : "a format this diagram reads"}.`,
        ...tail,
      ].join(" "),
    };
  }

  const drawn = drawSchema(schema, model);
  const total = schema.entities.size;
  const shown = Math.min(total, MAX_ENTITIES);
  const summary = [
    `${shown} ${shown === 1 ? "table" : "tables"} and ${drawn.relations} ${drawn.relations === 1 ? "relationship" : "relationships"} from ${parsed.length} ${source} ${parsed.length === 1 ? "file" : "files"}${total > shown ? `; showing ${shown} of ${total}` : ""}.`,
    ...tail,
  ].join(" ");
  return {
    available: true,
    mermaid: drawn.mermaid,
    model,
    summary,
    evidence: drawn.evidence,
    parts: drawn.parts,
  };
}

export const erd: DiagramKindDefinition = {
  id: "erd",
  version: 1,
  // Only ORM model files reach a model, but the rate limit is checked before the files are read.
  usesModel: true,
  build: async ({ readTargeted, apiKey, signal }) =>
    buildErd({
      read: await readTargeted("schema"),
      readModelFiles: readOrmFiles({ apiKey, signal }),
    }),
};
