import { entityKey, type SchemaDraft, type SchemaEntity } from "./schema-model";

/**
 * SQL DDL for PostgreSQL, MySQL and SQLite, read without running it. A tokenizer that knows each dialect's
 * quoting (`"x"`, `` `x` ``, `[x]`, `$tag$…$tag$`) splits the file into statements; only the statements that
 * shape tables are read: CREATE/ALTER/DROP/RENAME TABLE and CREATE/DROP UNIQUE INDEX, including those inside
 * `DO $$ … $$` blocks, as Drizzle writes its foreign keys. Everything else, such as functions, inserts and
 * defaults, is skipped and never drawn. The SQL parser libraries were tried first and rejected each fixture's
 * real files in turn: node-sql-parser rejects valid Postgres and SQLite DDL, and pgsql-ast-parser reads only
 * Postgres.
 */

type TokenKind = "word" | "ident" | "string" | "number" | "punct" | "body";
interface Token {
  kind: TokenKind;
  value: string;
}

/** Tokens past this are not read; the reader's budget keeps real files far below it. */
const MAX_TOKENS = 400_000;

function tokenize(sql: string): { tokens: Token[]; error: string | null } {
  const tokens: Token[] = [];
  let i = 0;
  const lineAt = (index: number) => sql.slice(0, index).split("\n").length;
  const closing = (
    open: number,
    quote: string,
    kind: TokenKind,
    backslash = false,
  ) => {
    let j = open + 1;
    let value = "";
    for (;;) {
      if (j >= sql.length) return null;
      const char = sql[j]!;
      // In Postgres's E'…' strings a backslash escapes the next character, a quote included.
      if (backslash && char === "\\") {
        value += sql[j + 1] ?? "";
        j += 2;
        continue;
      }
      if (char === quote) {
        // A doubled quote is the quote itself.
        if (sql[j + 1] === quote && quote !== "]") {
          value += quote;
          j += 2;
          continue;
        }
        tokens.push({ kind, value });
        return j + 1;
      }
      value += char;
      j++;
    }
  };

  // Where the statement being read starts, to find `COPY … FROM stdin;`, whose rows follow it as raw text.
  let statementStart = 0;
  while (i < sql.length) {
    if (tokens.length > MAX_TOKENS)
      return { tokens, error: "it is too long to read in full" };
    const char = sql[i]!;
    const next = sql[i + 1];
    if (/\s/.test(char)) {
      i++;
    } else if (char === "-" && next === "-") {
      const end = sql.indexOf("\n", i);
      i = end < 0 ? sql.length : end;
    } else if (char === "/" && next === "*") {
      const end = sql.indexOf("*/", i + 2);
      if (end < 0)
        return {
          tokens,
          error: `a comment at line ${lineAt(i)} is not closed`,
        };
      i = end + 2;
    } else if (
      char === "'" ||
      ((char === "E" || char === "e") && next === "'")
    ) {
      const start = char === "'" ? i : i + 1;
      const end = closing(start, "'", "string", char !== "'");
      if (end === null)
        return { tokens, error: `a string at line ${lineAt(i)} is not closed` };
      i = end;
    } else if (char === '"' || char === "`") {
      const end = closing(i, char, "ident");
      if (end === null)
        return { tokens, error: `a name at line ${lineAt(i)} is not closed` };
      i = end;
    } else if (char === "[" && next !== "]" && !/\d/.test(next ?? "")) {
      const end = closing(i, "]", "ident");
      if (end === null)
        return { tokens, error: `a name at line ${lineAt(i)} is not closed` };
      i = end;
    } else if (
      char === "$" &&
      /^\$(?:[A-Za-z_][\w]*)?\$/.test(sql.slice(i, i + 64))
    ) {
      const tag = /^\$(?:[A-Za-z_][\w]*)?\$/.exec(sql.slice(i, i + 64))![0];
      const end = sql.indexOf(tag, i + tag.length);
      if (end < 0)
        return {
          tokens,
          error: `a quoted body at line ${lineAt(i)} is not closed`,
        };
      tokens.push({ kind: "body", value: sql.slice(i + tag.length, end) });
      i = end + tag.length;
    } else if (/[A-Za-z_]/.test(char)) {
      const word = /^[A-Za-z_][\w$]*/.exec(sql.slice(i, i + 256))![0];
      tokens.push({ kind: "word", value: word });
      i += word.length;
    } else if (/\d/.test(char)) {
      const number = /^\d+(?:\.\d+)?/.exec(sql.slice(i, i + 64))![0];
      tokens.push({ kind: "number", value: number });
      i += number.length;
    } else {
      tokens.push({ kind: "punct", value: char });
      i++;
      if (char !== ";") continue;
      const statement = tokens.slice(statementStart, -1);
      statementStart = tokens.length;
      if (
        /^copy$/i.test(statement[0]?.value ?? "") &&
        statement.some((token) => /^stdin$/i.test(token.value))
      ) {
        // A dump's table data: rows up to a line that is only `\.`.
        const end = /^\\\.\r?$/m.exec(sql.slice(i));
        if (!end)
          return {
            tokens,
            error: `the data after line ${lineAt(i)} does not end`,
          };
        i += end.index + end[0].length;
      }
    }
  }
  return { tokens, error: null };
}

function statements(tokens: Token[]): Token[][] {
  const out: Token[][] = [];
  let current: Token[] = [];
  for (const token of tokens) {
    if (token.kind === "punct" && token.value === ";") {
      if (current.length) out.push(current);
      current = [];
    } else {
      current.push(token);
    }
  }
  if (current.length) out.push(current);
  return out;
}

/** Splits at commas outside parentheses. */
function splitTopLevel(tokens: Token[]): Token[][] {
  const parts: Token[][] = [];
  let current: Token[] = [];
  let depth = 0;
  for (const token of tokens) {
    if (token.kind === "punct" && token.value === "(") depth++;
    if (token.kind === "punct" && token.value === ")") depth--;
    if (depth === 0 && token.kind === "punct" && token.value === ",") {
      parts.push(current);
      current = [];
    } else {
      current.push(token);
    }
  }
  if (current.length) parts.push(current);
  return parts;
}

class Cursor {
  index = 0;
  constructor(readonly tokens: Token[]) {}

  get done() {
    return this.index >= this.tokens.length;
  }
  peek(offset = 0): Token | undefined {
    return this.tokens[this.index + offset];
  }
  isWord(value: string, offset = 0) {
    const token = this.peek(offset);
    return token?.kind === "word" && token.value.toLowerCase() === value;
  }
  isPunct(value: string, offset = 0) {
    const token = this.peek(offset);
    return token?.kind === "punct" && token.value === value;
  }
  /** Consumes the words in order if all are next. */
  take(...words: string[]) {
    if (!words.every((word, offset) => this.isWord(word, offset))) return false;
    this.index += words.length;
    return true;
  }
  name(): string | null {
    const token = this.peek();
    if (token?.kind !== "word" && token?.kind !== "ident") return null;
    this.index++;
    // Unquoted names fold to lower case in Postgres; matching ignores case anyway, so keep them as written.
    return token.value;
  }
  /** `a`, `a.b` or `a.b.c`, as schema and name. */
  qualifiedName(): { schema: string | null; name: string } | null {
    const parts: string[] = [];
    for (;;) {
      const part = this.name();
      if (part === null) return null;
      parts.push(part);
      if (!this.isPunct(".")) break;
      this.index++;
    }
    return {
      schema: parts.length > 1 ? parts[parts.length - 2]! : null,
      name: parts[parts.length - 1]!,
    };
  }
  /** The tokens inside the parentheses that start here, consumed with them. */
  group(): Token[] | null {
    if (!this.isPunct("(")) return null;
    let depth = 0;
    const start = this.index;
    for (; this.index < this.tokens.length; this.index++) {
      const token = this.tokens[this.index]!;
      if (token.kind === "punct" && token.value === "(") depth++;
      if (token.kind === "punct" && token.value === ")" && --depth === 0) {
        this.index++;
        return this.tokens.slice(start + 1, this.index - 1);
      }
    }
    return this.tokens.slice(start + 1);
  }
  /** Column names in parentheses, without lengths or sort orders: `(a, b(10) DESC)` gives a, b. */
  columns(): string[] | null {
    const inner = this.group();
    if (!inner) return null;
    return splitTopLevel(inner)
      .map((part) => part[0])
      .filter((token) => token?.kind === "word" || token?.kind === "ident")
      .map((token) => token!.value);
  }
  skipGroup() {
    if (this.isPunct("(")) this.group();
    else this.index++;
  }
}

/** Words that end a column's type and start its constraints. */
const COLUMN_CONSTRAINT = new Set([
  "constraint",
  "not",
  "null",
  "default",
  "primary",
  "unique",
  "references",
  "check",
  "collate",
  "generated",
  "auto_increment",
  "autoincrement",
  "comment",
  "on",
  "as",
  "identity",
]);

function typeText(tokens: Token[]): string {
  let text = "";
  for (const token of tokens) {
    const { value } = token;
    if (token.kind === "punct") text += value === "," ? ", " : value;
    else text += text && !/[(.[]$/.test(text) ? ` ${value}` : value;
  }
  return text.replace(/\s+\(/g, "(");
}

interface Context {
  draft: SchemaDraft;
  file: string;
  /** Tables changed here but created in no file read. */
  unknown: Set<string>;
}

function newEntity(
  name: { schema: string | null; name: string },
  file: string,
): SchemaEntity {
  return {
    name: name.name,
    schema: name.schema,
    fields: [],
    primaryKey: [],
    primaryKeyName: null,
    unique: [],
    file,
    source: "sql",
    notes: [],
  };
}

/** A column definition, as in CREATE TABLE or ALTER TABLE … ADD COLUMN. */
function column(context: Context, key: string, tokens: Token[]) {
  const entity = context.draft.entity(key);
  const cursor = new Cursor(tokens);
  const name = cursor.name();
  if (!entity || name === null) return;
  const typeTokens: Token[] = [];
  while (!cursor.done) {
    const token = cursor.peek()!;
    if (
      token.kind === "word" &&
      COLUMN_CONSTRAINT.has(token.value.toLowerCase())
    )
      break;
    if (cursor.isWord("character") && cursor.isWord("set", 1)) break;
    if (token.kind === "punct" && token.value === "(") {
      const start = cursor.index;
      cursor.group();
      typeTokens.push(...tokens.slice(start, cursor.index));
      continue;
    }
    typeTokens.push(token);
    cursor.index++;
  }
  // A column defined again (MySQL's MODIFY) keeps its keys; only its type and nullability are restated. In SQL a
  // column is nullable unless it says NOT NULL or is the primary key.
  let field = context.draft.field(entity, name);
  if (field) {
    field.type = typeText(typeTokens);
    field.nullable = true;
  } else {
    field = { name, type: typeText(typeTokens), nullable: true };
    entity.fields.push(field);
  }

  let constraint: string | null = null;
  while (!cursor.done) {
    if (cursor.take("constraint")) {
      constraint = cursor.name();
    } else if (cursor.take("not", "null")) {
      field.nullable = false;
    } else if (cursor.take("primary", "key")) {
      entity.primaryKey = [name];
      entity.primaryKeyName = constraint;
      field.nullable = false;
    } else if (cursor.take("unique")) {
      cursor.take("key");
      entity.unique.push({ name: constraint, fields: [name] });
    } else if (cursor.take("references")) {
      const to = cursor.qualifiedName();
      const references = cursor.columns() ?? [];
      if (to)
        context.draft.foreignKeys.push({
          name: constraint,
          from: key,
          fields: [name],
          to,
          references,
          label: null,
          file: context.file,
        });
    } else if (cursor.take("default")) {
      // The default value is never drawn: skip it, parentheses and casts included.
      cursor.skipGroup();
      while (cursor.isPunct(":") && cursor.isPunct(":", 1)) {
        cursor.index += 2;
        cursor.qualifiedName();
        if (cursor.isPunct("(")) cursor.group();
      }
    } else {
      cursor.skipGroup();
    }
  }
}

/** A table constraint: PRIMARY KEY, UNIQUE or FOREIGN KEY, with or without CONSTRAINT name. */
function tableConstraint(
  context: Context,
  key: string,
  tokens: Token[],
): boolean {
  const entity = context.draft.entity(key);
  const cursor = new Cursor(tokens);
  let name: string | null = null;
  if (cursor.take("constraint")) name = cursor.name();
  if (cursor.take("primary", "key")) {
    const fields = cursor.columns() ?? [];
    if (entity) {
      entity.primaryKey = fields;
      entity.primaryKeyName = name;
      for (const field of fields) {
        const found = context.draft.field(entity, field);
        if (found) found.nullable = false;
      }
    }
    return true;
  }
  if (cursor.isWord("unique")) {
    cursor.index++;
    if (!cursor.take("key")) cursor.take("index");
    if (!cursor.isPunct("(")) name = cursor.name() ?? name;
    const fields = cursor.columns() ?? [];
    if (entity && fields.length) entity.unique.push({ name, fields });
    return true;
  }
  if (cursor.take("foreign", "key")) {
    if (!cursor.isPunct("(")) name = cursor.name() ?? name;
    const fields = cursor.columns() ?? [];
    if (!cursor.take("references")) return true;
    const to = cursor.qualifiedName();
    const references = cursor.columns() ?? [];
    if (entity && to && fields.length)
      context.draft.foreignKeys.push({
        name,
        from: key,
        fields,
        to,
        references,
        label: null,
        file: context.file,
      });
    return true;
  }
  // CHECK, EXCLUDE and MySQL's KEY, INDEX, FULLTEXT and SPATIAL describe no table or relationship.
  const first = tokens[0];
  return (
    name !== null ||
    (first?.kind === "word" &&
      /^(check|exclude|key|index|fulltext|spatial|like|period)$/i.test(
        first.value,
      ))
  );
}

function createTable(context: Context, cursor: Cursor) {
  const ifNotExists = cursor.take("if", "not", "exists");
  const name = cursor.qualifiedName();
  if (!name) return;
  const key = entityKey(name.schema, name.name);
  // IF NOT EXISTS leaves a table that is already there as it is.
  if (ifNotExists && context.draft.entity(key)) return;
  context.draft.dropEntity(key);
  const entity = newEntity(name, context.file);
  context.draft.entities.set(key, entity);
  const body = cursor.group();
  if (!body) {
    entity.notes.push(
      "Created from a query or another table; its columns are not listed.",
    );
    context.draft.note(
      context.file,
      `${name.name} is created from a query, so its columns are not drawn`,
    );
    return;
  }
  for (const part of splitTopLevel(body)) {
    if (!tableConstraint(context, key, part)) column(context, key, part);
  }
}

function alterTable(context: Context, cursor: Cursor) {
  cursor.take("if", "exists");
  cursor.take("only");
  const name = cursor.qualifiedName();
  if (!name) return;
  const key = entityKey(name.schema, name.name);
  if (!context.draft.entity(key)) {
    context.unknown.add(name.name);
    return;
  }
  for (const action of splitTopLevel(cursor.tokens.slice(cursor.index))) {
    const step = new Cursor(action);
    if (step.take("add")) {
      if (
        step.isWord("constraint") ||
        step.isWord("primary") ||
        step.isWord("unique") ||
        step.isWord("foreign")
      ) {
        tableConstraint(context, key, action.slice(step.index));
      } else {
        step.take("column");
        step.take("if", "not", "exists");
        column(context, key, action.slice(step.index));
      }
    } else if (step.take("drop")) {
      if (
        step.take("constraint") ||
        step.take("foreign", "key") ||
        step.take("index") ||
        step.take("key")
      ) {
        step.take("if", "exists");
        const constraint = step.name();
        if (constraint) context.draft.dropConstraint(key, constraint);
      } else if (step.take("primary", "key")) {
        const entity = context.draft.entity(key);
        if (entity) {
          entity.primaryKey = [];
          entity.primaryKeyName = null;
        }
      } else {
        step.take("column");
        step.take("if", "exists");
        const field = step.name();
        if (field) context.draft.dropField(key, field);
      }
    } else if (step.take("rename")) {
      if (step.take("to") || step.take("as")) {
        const next = step.qualifiedName();
        if (next)
          context.draft.renameEntity(
            key,
            next.schema ?? name.schema,
            next.name,
          );
        return;
      }
      if (step.take("constraint") || step.take("index") || step.take("key"))
        continue;
      step.take("column");
      const from = step.name();
      if (!step.take("to")) continue;
      const to = step.name();
      if (from && to) context.draft.renameField(key, from, to);
    } else if (step.take("alter")) {
      step.take("column");
      const field = step.name();
      const entity = context.draft.entity(key);
      const found =
        entity && field ? context.draft.field(entity, field) : undefined;
      if (!found) continue;
      if (step.take("set", "not", "null")) found.nullable = false;
      else if (step.take("drop", "not", "null")) found.nullable = true;
      else if (step.take("set", "data", "type") || step.take("type")) {
        const type: Token[] = [];
        while (!step.done && !step.isWord("using") && !step.isWord("collate")) {
          type.push(step.peek()!);
          step.index++;
        }
        found.type = typeText(type);
      }
    } else if (step.take("modify")) {
      step.take("column");
      column(context, key, action.slice(step.index));
    } else if (step.take("change")) {
      step.take("column");
      const from = step.name();
      if (from) {
        context.draft.renameField(key, from, step.peek()?.value ?? from);
        column(context, key, action.slice(step.index));
      }
    }
  }
}

function createIndex(context: Context, cursor: Cursor) {
  cursor.take("concurrently");
  cursor.take("if", "not", "exists");
  const name = cursor.isWord("on") ? null : cursor.name();
  if (!cursor.take("on")) return;
  cursor.take("only");
  const table = cursor.qualifiedName();
  if (!table) return;
  if (cursor.take("using")) cursor.name();
  const inner = cursor.group();
  const rest = cursor.tokens.slice(cursor.index);
  // A partial unique index (WHERE …) does not make its columns unique for every row, so it is not a key.
  if (
    !inner ||
    rest.some((token) => token.kind === "word" && /^where$/i.test(token.value))
  )
    return;
  const parts = splitTopLevel(inner);
  // An expression index, such as lower(email), is not a column set.
  const plain = (part: Token[]) =>
    (part[0]?.kind === "word" || part[0]?.kind === "ident") &&
    !part.some((token) => token.kind === "punct" && token.value === "(");
  if (!parts.every(plain)) return;
  const entity = context.draft.entity(entityKey(table.schema, table.name));
  if (!entity) {
    context.unknown.add(table.name);
    return;
  }
  entity.unique.push({ name, fields: parts.map((part) => part[0]!.value) });
}

function dropTable(context: Context, cursor: Cursor) {
  cursor.take("if", "exists");
  const names = splitTopLevel(cursor.tokens.slice(cursor.index));
  // CASCADE also drops the foreign keys of other tables that point here. Without it Postgres refuses while any
  // do, and SQLite keeps them, so a table rebuilt under the same name is still their target.
  const cascade = names.at(-1)?.some((token) => /^cascade$/i.test(token.value));
  for (const part of names) {
    const name = new Cursor(part).qualifiedName();
    if (name)
      context.draft.dropEntity(entityKey(name.schema, name.name), cascade);
  }
}

function statement(context: Context, tokens: Token[], depth: number) {
  const cursor = new Cursor(tokens);
  if (cursor.take("create")) {
    cursor.take("or", "replace");
    for (const word of ["global", "local", "temp", "temporary", "unlogged"])
      cursor.take(word);
    if (cursor.take("table")) return createTable(context, cursor);
    if (cursor.take("unique", "index")) return createIndex(context, cursor);
    return;
  }
  if (cursor.take("alter", "table")) return alterTable(context, cursor);
  if (cursor.take("drop", "table")) return dropTable(context, cursor);
  if (cursor.take("drop", "index")) {
    cursor.take("concurrently");
    cursor.take("if", "exists");
    const name = cursor.qualifiedName();
    if (!name) return;
    // MySQL names the table (DROP INDEX i ON t); Postgres looks in the index's schema, public when unqualified.
    if (cursor.take("on")) {
      const table = cursor.qualifiedName();
      if (table)
        context.draft.dropIndex(name.name, entityKey(table.schema, table.name));
    } else {
      context.draft.dropIndex(name.name, null, name.schema);
    }
    return;
  }
  if (cursor.take("rename", "table")) {
    for (const part of splitTopLevel(tokens.slice(cursor.index))) {
      const step = new Cursor(part);
      const from = step.qualifiedName();
      if (!from || !step.take("to")) continue;
      const to = step.qualifiedName();
      if (to)
        context.draft.renameEntity(
          entityKey(from.schema, from.name),
          to.schema ?? from.schema,
          to.name,
        );
    }
    return;
  }
  // Drizzle and hand-written migrations wrap DDL in `DO $$ BEGIN … END $$`, sometimes behind IF … THEN: read
  // the table statements inside, one level deep.
  if (depth === 0 && cursor.isWord("do")) {
    const body = tokens.find((token) => token.kind === "body");
    if (!body) return;
    const inner = tokenize(body.value);
    for (const part of statements(inner.tokens)) {
      const start = part.findIndex(
        (token, index) =>
          token.kind === "word" &&
          /^(alter|create)$/i.test(token.value) &&
          part[index + 1]?.kind === "word" &&
          /^(table|unique)$/i.test(part[index + 1]!.value),
      );
      if (start >= 0) statement(context, part.slice(start), depth + 1);
    }
  }
}

/** Reads one SQL file into the draft, in order. */
export function readSqlFile(draft: SchemaDraft, file: string, sql: string) {
  const { tokens, error } = tokenize(sql);
  const context: Context = { draft, file, unknown: new Set() };
  const parts = statements(tokens);
  // A statement cut off by an unclosed quote is incomplete: drop it rather than read half of it.
  const last = tokens[tokens.length - 1];
  if (error && !(last?.kind === "punct" && last.value === ";")) parts.pop();
  for (const part of parts) statement(context, part, 0);
  if (error) draft.note(file, `${error}, so the rest of the file was not read`);
  if (context.unknown.size)
    draft.note(
      file,
      `it changes ${context.unknown.size === 1 ? "a table" : `${context.unknown.size} tables`} created in no file read (${[...context.unknown].slice(0, 3).join(", ")}${context.unknown.size > 3 ? ", …" : ""})`,
    );
}
