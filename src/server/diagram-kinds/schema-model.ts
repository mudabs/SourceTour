/**
 * The data model every schema reader produces, whatever it read: Prisma, SQL DDL, or ORM files read by a model.
 * Readers add tables, keys and foreign keys as they meet them; `resolveSchema` then matches references to
 * tables, which may come later or from another file, and works out each relationship's cardinality from the keys
 * and nullability the files state. Nothing is inferred from names.
 */

type SchemaSource = "prisma" | "sql" | "model";

export interface SchemaField {
  name: string;
  /** As written, such as `varchar(255)` or `String`; empty when the file gives none. */
  type: string;
  /** Null when the file does not say. */
  nullable: boolean | null;
}

export interface SchemaEntity {
  /** As written in the file that defines it. */
  name: string;
  /** Null for the default schema (`public`, `main`, `dbo`) or none. */
  schema: string | null;
  fields: SchemaField[];
  primaryKey: string[];
  /** The primary key constraint's name, so a later `DROP CONSTRAINT` can remove it. */
  primaryKeyName: string | null;
  /** Unique column sets, each with its constraint or index name when it has one. */
  unique: { name: string | null; fields: string[] }[];
  file: string;
  source: SchemaSource;
  /** Facts for the reader that the diagram cannot show, such as a Prisma `@@map` table name. */
  notes: string[];
}

/** A foreign key: `fields` of `from` point at `references` of `to`. */
export interface SchemaForeignKey {
  name: string | null;
  from: string;
  fields: string[];
  /** The target table as written; resolved when every file is read. */
  to: { schema: string | null; name: string };
  /** Empty means the target's primary key. */
  references: string[];
  /** Null names it by its columns, as they are when every file is read. */
  label: string | null;
  file: string;
}

/** A many-to-many relationship stated without a join table, such as Prisma's implicit one. */
export interface SchemaManyToMany {
  a: string;
  b: string;
  label: string;
  file: string;
}

/** One end of a relationship: how many rows of that table one row on the other side relates to. */
export type Cardinality = "one" | "zero-or-one" | "zero-or-many";

interface SchemaRelation {
  /** The table the relationship points to (the referenced one); entity keys. */
  parent: string;
  child: string;
  parentEnd: Cardinality;
  childEnd: Cardinality;
  fields: string[];
  label: string;
  file: string;
}

const DEFAULT_SCHEMAS = new Set(["public", "main", "dbo"]);

export function entityKey(schema: string | null, name: string): string {
  const owner =
    schema && !DEFAULT_SCHEMAS.has(schema.toLowerCase()) ? schema : null;
  return `${owner ? `${owner}.` : ""}${name}`.toLowerCase();
}

export function displayName(entity: SchemaEntity): string {
  return entity.schema ? `${entity.schema}.${entity.name}` : entity.name;
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const sameSet = (a: string[], b: string[]) =>
  a.length > 0 &&
  a.length === b.length &&
  a.every((field) => b.some((other) => same(field, other)));

/** Everything the readers found, plus what they could not account for. */
export class SchemaDraft {
  readonly entities = new Map<string, SchemaEntity>();
  readonly foreignKeys: SchemaForeignKey[] = [];
  readonly manyToMany: SchemaManyToMany[] = [];
  /** Per file: what was only partly read, and why. Shown in the summary. */
  readonly notes = new Map<string, Set<string>>();

  note(file: string, message: string) {
    const notes = this.notes.get(file) ?? new Set<string>();
    notes.add(message);
    this.notes.set(file, notes);
  }

  entity(key: string): SchemaEntity | undefined {
    return this.entities.get(key);
  }

  field(entity: SchemaEntity, name: string): SchemaField | undefined {
    return entity.fields.find((field) => same(field.name, name));
  }

  /** Drops a table and its foreign keys; with `incoming`, also the foreign keys that point to it. */
  dropEntity(key: string, incoming = false) {
    this.entities.delete(key);
    for (let i = this.foreignKeys.length - 1; i >= 0; i--) {
      const foreignKey = this.foreignKeys[i]!;
      if (
        foreignKey.from === key ||
        (incoming &&
          entityKey(foreignKey.to.schema, foreignKey.to.name) === key)
      )
        this.foreignKeys.splice(i, 1);
    }
  }

  dropField(key: string, name: string) {
    const entity = this.entities.get(key);
    if (!entity) return;
    entity.fields = entity.fields.filter((field) => !same(field.name, name));
    entity.primaryKey = entity.primaryKey.filter((field) => !same(field, name));
    entity.unique = entity.unique.filter(
      (set) => !set.fields.some((field) => same(field, name)),
    );
    for (let i = this.foreignKeys.length - 1; i >= 0; i--) {
      const foreignKey = this.foreignKeys[i]!;
      if (
        foreignKey.from === key &&
        foreignKey.fields.some((field) => same(field, name))
      )
        this.foreignKeys.splice(i, 1);
    }
  }

  renameField(key: string, from: string, to: string) {
    const entity = this.entities.get(key);
    const field = entity && this.field(entity, from);
    if (!entity || !field) return;
    field.name = to;
    const rename = (name: string) => (same(name, from) ? to : name);
    entity.primaryKey = entity.primaryKey.map(rename);
    for (const set of entity.unique) set.fields = set.fields.map(rename);
    for (const foreignKey of this.foreignKeys) {
      if (foreignKey.from === key)
        foreignKey.fields = foreignKey.fields.map(rename);
    }
  }

  renameEntity(key: string, schema: string | null, name: string) {
    const entity = this.entities.get(key);
    if (!entity) return;
    const next = entityKey(schema, name);
    this.entities.delete(key);
    entity.name = name;
    entity.schema = schema;
    this.entities.set(next, entity);
    for (const foreignKey of this.foreignKeys) {
      if (foreignKey.from === key) foreignKey.from = next;
      if (entityKey(foreignKey.to.schema, foreignKey.to.name) === key)
        foreignKey.to = { schema, name };
    }
  }

  /** Drops a named constraint: a foreign key, a unique set or the primary key. */
  dropConstraint(key: string, name: string) {
    for (let i = this.foreignKeys.length - 1; i >= 0; i--) {
      const foreignKey = this.foreignKeys[i]!;
      if (
        foreignKey.from === key &&
        foreignKey.name &&
        same(foreignKey.name, name)
      )
        this.foreignKeys.splice(i, 1);
    }
    const entity = this.entities.get(key);
    if (!entity) return;
    entity.unique = entity.unique.filter(
      (set) => !set.name || !same(set.name, name),
    );
    if (entity.primaryKeyName && same(entity.primaryKeyName, name)) {
      entity.primaryKey = [];
      entity.primaryKeyName = null;
    }
  }

  /** Drops a unique index by name: on the table given, or else on the tables of its schema (index names are per schema). */
  dropIndex(name: string, table: string | null, schema: string | null = null) {
    const owner = entityKey(schema, "");
    for (const [key, entity] of this.entities) {
      if (table ? key !== table : entityKey(entity.schema, "") !== owner)
        continue;
      entity.unique = entity.unique.filter(
        (set) => !set.name || !same(set.name, name),
      );
    }
  }
}

/** The finished model: relationships matched to tables, with cardinality from keys and nullability. */
export interface ResolvedSchema {
  entities: Map<string, SchemaEntity>;
  relations: SchemaRelation[];
  /** Per entity key, the fields that are part of a foreign key. */
  foreignKeyFields: Map<string, Set<string>>;
  notes: Map<string, Set<string>>;
}

export function resolveSchema(draft: SchemaDraft): ResolvedSchema {
  const relations: SchemaRelation[] = [];
  const foreignKeyFields = new Map<string, Set<string>>();
  const byName = new Map<string, string[]>();
  for (const [key, entity] of draft.entities) {
    const name = entity.name.toLowerCase();
    byName.set(name, [...(byName.get(name) ?? []), key]);
  }
  // Whether any table read is in a schema of its own (not public, main or dbo).
  const schemas = [...draft.entities.values()].some(
    (entity) => entityKey(entity.schema, "") !== "",
  );
  const find = (to: SchemaForeignKey["to"]) => {
    const exact = entityKey(to.schema, to.name);
    if (draft.entities.has(exact)) return exact;
    // A reference to a schema of its own names that schema's table, never one elsewhere; only when no table read has
    // a schema (MySQL's `db.table`) can the qualifier be ignored.
    if (entityKey(to.schema, "") !== "" && schemas) return undefined;
    // `REFERENCES users` from another schema's table, or `db.users` for an unqualified table: only when the name
    // picks out one table.
    const candidates = byName.get(to.name.toLowerCase()) ?? [];
    return candidates.length === 1 ? candidates[0] : undefined;
  };

  for (const foreignKey of draft.foreignKeys) {
    const child = draft.entities.get(foreignKey.from);
    const parentKey = find(foreignKey.to);
    const parent = parentKey && draft.entities.get(parentKey);
    if (!child || !parentKey || !parent) {
      draft.note(
        foreignKey.file,
        "a foreign key points to a table that is not in the files read",
      );
      continue;
    }
    const fields = foreignKey.fields.filter((name) => draft.field(child, name));
    if (fields.length === 0) continue;
    const marked = foreignKeyFields.get(foreignKey.from) ?? new Set<string>();
    for (const name of fields) marked.add(name.toLowerCase());
    foreignKeyFields.set(foreignKey.from, marked);

    const nullable = fields.some(
      (name) => draft.field(child, name)?.nullable !== false,
    );
    // At most one child row per parent row when the foreign key is itself unique: the primary key or a unique set.
    const unique =
      sameSet(fields, child.primaryKey) ||
      child.unique.some((set) => sameSet(fields, set.fields));
    relations.push({
      parent: parentKey,
      child: foreignKey.from,
      parentEnd: nullable ? "zero-or-one" : "one",
      childEnd: unique ? "zero-or-one" : "zero-or-many",
      fields,
      label: foreignKey.label ?? fields.join(", "),
      file: foreignKey.file,
    });
  }
  for (const link of draft.manyToMany) {
    if (draft.entities.has(link.a) && draft.entities.has(link.b)) {
      relations.push({
        parent: link.a,
        child: link.b,
        parentEnd: "zero-or-many",
        childEnd: "zero-or-many",
        fields: [],
        label: link.label,
        file: link.file,
      });
    }
  }
  return {
    entities: draft.entities,
    relations,
    foreignKeyFields,
    notes: draft.notes,
  };
}
