import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readPrismaFiles } from "./prisma-schema";
import {
  displayName,
  resolveSchema,
  SchemaDraft,
  type ResolvedSchema,
} from "./schema-model";
import { readSqlFile } from "./sql-schema";

const fixture = (name: string) =>
  readFileSync(
    new URL(`./__fixtures__/schema/${name}`, import.meta.url),
    "utf8",
  );

/** Tables as "name: field type [keys] (null)", relationships as "parent end--end child: label". */
function outline(schema: ResolvedSchema) {
  const name = (key: string) => displayName(schema.entities.get(key)!);
  return {
    tables: [...schema.entities.entries()].map(([key, entity]) => {
      const foreign = schema.foreignKeyFields.get(key) ?? new Set();
      const fields = entity.fields.map((field) => {
        const keys = [
          entity.primaryKey.some(
            (k) => k.toLowerCase() === field.name.toLowerCase(),
          ) && "PK",
          foreign.has(field.name.toLowerCase()) && "FK",
          entity.unique.some(
            (set) =>
              set.fields.length === 1 &&
              set.fields[0]!.toLowerCase() === field.name.toLowerCase(),
          ) && "UK",
        ].filter(Boolean);
        return `${field.name} ${field.type}${keys.length ? ` ${keys.join(",")}` : ""}${field.nullable === false ? "" : field.nullable ? " null" : " null?"}`;
      });
      return `${displayName(entity)}: ${fields.join("; ")}`;
    }),
    relations: schema.relations.map(
      (r) =>
        `${name(r.parent)} ${r.parentEnd}--${r.childEnd} ${name(r.child)}: ${r.label}`,
    ),
    notes: [...schema.notes.entries()].map(
      ([file, notes]) => `${file}: ${[...notes].join("; ")}`,
    ),
  };
}

async function prisma(files: Record<string, string>) {
  const draft = new SchemaDraft();
  const result = await readPrismaFiles(
    draft,
    Object.entries(files).map(([path, text]) => ({ path, text })),
  );
  return { ...outline(resolveSchema(draft)), ...result };
}

function sql(files: Record<string, string>) {
  const draft = new SchemaDraft();
  for (const [path, text] of Object.entries(files))
    readSqlFile(draft, path, text);
  return outline(resolveSchema(draft));
}

describe("Prisma schemas", () => {
  it("reads models, keys, one-to-one, self and implicit many-to-many relations", async () => {
    expect(
      await prisma({ "prisma/schema.prisma": fixture("schema.prisma") }),
    ).toEqual({
      tables: [
        "auth.User: id String PK; email String UK; managerId String FK null; role Role",
        "public.Profile: userId String PK,FK; bio String null",
        "public.Post: id Int PK; authorId String FK null; slug String; tenant String",
        "public.Group: id Int PK",
        "public.Like: postId Int PK,FK; userId String PK",
      ],
      relations: [
        "auth.User zero-or-one--zero-or-many auth.User: manager",
        "auth.User one--zero-or-one public.Profile: user",
        "auth.User zero-or-one--zero-or-many public.Post: author",
        "public.Post one--zero-or-many public.Like: post",
        "auth.User zero-or-many--zero-or-many public.Group: groups",
        "auth.User zero-or-many--zero-or-many auth.User: Friends",
      ],
      notes: [],
      read: ["prisma/schema.prisma"],
      failed: [],
    });
  });

  it("matches relations across files and reports a file it cannot parse", async () => {
    expect(
      await prisma({
        "prisma/schema/user.prisma":
          "model User {\n  id    Int    @id\n  posts Post[]\n}\n",
        "prisma/schema/post.prisma":
          "model Post {\n  id     Int  @id\n  userId Int  @unique\n  user   User @relation(fields: [userId], references: [id])\n}\n",
        "prisma/broken.prisma": "model {",
      }),
    ).toMatchObject({
      tables: ["User: id Int PK", "Post: id Int PK; userId Int FK,UK"],
      relations: ["User one--zero-or-one Post: user"],
      read: ["prisma/schema/user.prisma", "prisma/schema/post.prisma"],
      failed: ["prisma/broken.prisma"],
    });
  });
});

describe("SQL DDL", () => {
  it.each([
    [
      "prisma-migration.sql",
      {
        tables: [
          "User: id TEXT PK; email TEXT UK; role Role; createdAt TIMESTAMP(3)",
          "Post: id SERIAL PK; title VARCHAR(255); authorId TEXT FK null; tags TEXT[] null",
        ],
        relations: ["User zero-or-one--zero-or-many Post: authorId"],
        notes: [],
      },
    ],
    [
      "structure.sql",
      {
        tables: [
          "public.accounts: id bigint PK; name character varying; settings jsonb",
          "public.memberships: account_id bigint PK,FK; user_id uuid PK,FK; role text null",
          "public.users: id uuid PK; manager_id uuid FK null; email public.citext UK",
        ],
        relations: [
          "public.accounts one--zero-or-many public.memberships: account_id",
          "public.users one--zero-or-many public.memberships: user_id",
          "public.users zero-or-one--zero-or-many public.users: manager_id",
        ],
        notes: [],
      },
    ],
    [
      "mysql.sql",
      {
        tables: [
          "orders: id int unsigned PK; customer_id int unsigned FK; ref varchar(32) UK",
          "customers: id int unsigned PK; email varchar(255) UK",
        ],
        relations: ["customers one--zero-or-many orders: customer_id"],
        notes: [],
      },
    ],
    [
      "sqlite.sql",
      {
        tables: [
          "notes: id INTEGER PK; folder_id INTEGER FK null; body TEXT; parent_id INTEGER FK null",
          "folders: id INTEGER PK; name TEXT UK",
          "tags_notes: tag_id INTEGER PK,FK; note_id INTEGER PK,FK",
          "tags: id INTEGER PK",
        ],
        relations: [
          "folders zero-or-one--zero-or-many notes: folder_id",
          "notes zero-or-one--zero-or-many notes: parent_id",
          "tags one--zero-or-many tags_notes: tag_id",
          "notes one--zero-or-many tags_notes: note_id",
        ],
        notes: [],
      },
    ],
  ])("reads %s", (file, expected) => {
    expect(sql({ [file]: fixture(file) })).toEqual(expected);
  });

  it("reads foreign keys inside DO blocks and matches qualified names across files", () => {
    expect(
      sql({
        "drizzle/0000_users.sql":
          'CREATE TABLE "users" ("id" text PRIMARY KEY NOT NULL);',
        "drizzle/0001_sessions.sql": fixture("drizzle.sql"),
      }),
    ).toEqual({
      tables: [
        "users: id text PK",
        "sessions: id text PK; user_id text FK; expires_at timestamp with time zone",
      ],
      relations: ["users one--zero-or-many sessions: user_id"],
      notes: [],
    });
  });

  it("replays migrations: renames, drops and unique indexes change what is drawn", () => {
    expect(
      sql({
        "migrations/1.sql": [
          "CREATE TABLE teams (id int PRIMARY KEY, legacy text);",
          "CREATE TABLE people (id int PRIMARY KEY, team int, nick text, CONSTRAINT people_team_fk FOREIGN KEY (team) REFERENCES teams (id));",
          "CREATE TABLE badges (id int PRIMARY KEY, person_id int REFERENCES people);",
          "CREATE TABLE scratch (id int);",
        ].join("\n"),
        "migrations/2.sql": [
          "ALTER TABLE people RENAME COLUMN team TO team_id;",
          "ALTER TABLE people ALTER COLUMN team_id SET NOT NULL;",
          "ALTER TABLE teams DROP COLUMN legacy, ADD COLUMN slug text NOT NULL;",
          "ALTER TABLE people RENAME TO members;",
          "ALTER TABLE badges DROP CONSTRAINT IF EXISTS nothing_named_this;",
          "DROP TABLE IF EXISTS scratch;",
          "CREATE UNIQUE INDEX badges_person ON badges (person_id);",
          "CREATE UNIQUE INDEX people_nick ON members (lower(nick));",
          "CREATE UNIQUE INDEX teams_slug ON teams (slug) WHERE slug <> '';",
          "ALTER TABLE ghosts ADD COLUMN x int;",
        ].join("\n"),
      }),
    ).toEqual({
      tables: [
        "teams: id int PK; slug text",
        "badges: id int PK; person_id int FK,UK null",
        "members: id int PK; team_id int FK; nick text null",
      ],
      relations: [
        "teams one--zero-or-many members: team_id",
        "members zero-or-one--zero-or-one badges: person_id",
      ],
      notes: [
        "migrations/2.sql: it changes a table created in no file read (ghosts)",
      ],
    });
  });

  it("drops a foreign key by name, and keeps it when MySQL redefines the column", () => {
    const base =
      "CREATE TABLE a (id int PRIMARY KEY);\nCREATE TABLE b (id int PRIMARY KEY, a_id int, CONSTRAINT b_a FOREIGN KEY (a_id) REFERENCES a (id));\n";
    expect(
      sql({ "m.sql": `${base}ALTER TABLE b DROP CONSTRAINT b_a;` }).relations,
    ).toEqual([]);
    expect(
      sql({ "m.sql": `${base}ALTER TABLE b DROP FOREIGN KEY b_a;` }).relations,
    ).toEqual([]);
    expect(
      sql({ "m.sql": `${base}ALTER TABLE b MODIFY a_id bigint NOT NULL;` }),
    ).toMatchObject({
      tables: ["a: id int PK", "b: id int PK; a_id bigint FK"],
      relations: ["a one--zero-or-many b: a_id"],
    });
  });

  it("skips everything that is not a table, and never reads defaults or data", () => {
    const result = sql({
      "seed.sql": [
        "CREATE FUNCTION f() RETURNS int AS $body$ CREATE TABLE inside_function (id int); $body$ LANGUAGE sql;",
        "CREATE VIEW v AS SELECT 1;",
        "CREATE TABLE t (id int PRIMARY KEY, token text DEFAULT 'sk-secret-default', n int DEFAULT (1 + 2)::int NOT NULL);",
        "INSERT INTO t VALUES (1, 'sk-secret-insert', 3);",
        "CREATE TABLE copy AS SELECT * FROM t;",
      ].join("\n"),
    });
    expect(result).toEqual({
      tables: ["t: id int PK; token text null; n int", "copy: "],
      relations: [],
      notes: [
        "seed.sql: copy is created from a query, so its columns are not drawn",
      ],
    });
    expect(JSON.stringify(result)).not.toContain("secret");
  });

  it("reads past escaped quotes in E strings and the rows of COPY … FROM stdin", () => {
    expect(
      sql({
        "dump.sql": [
          "CREATE TABLE t (s text DEFAULT E'it\\'s', id int NOT NULL);",
          "COPY public.t (s, id) FROM stdin;",
          "it's; not SQL\t1",
          "\\.",
          "ALTER TABLE ONLY public.t ADD CONSTRAINT t_pkey PRIMARY KEY (id);",
          "CREATE TABLE u (id int);",
        ].join("\n"),
      }),
    ).toEqual({
      tables: ["t: s text null; id int PK", "u: id int null"],
      relations: [],
      notes: [],
    });
  });

  it("keeps a table that CREATE TABLE IF NOT EXISTS finds already there", () => {
    expect(
      sql({
        "m.sql": [
          "CREATE TABLE a (id int PRIMARY KEY);",
          "CREATE TABLE b (id int PRIMARY KEY, a_id int NOT NULL REFERENCES a (id));",
          "CREATE TABLE IF NOT EXISTS b (other int);",
          "CREATE TABLE IF NOT EXISTS c (id int);",
        ].join("\n"),
      }),
    ).toEqual({
      tables: ["a: id int PK", "b: id int PK; a_id int FK", "c: id int null"],
      relations: ["a one--zero-or-many b: a_id"],
      notes: [],
    });
  });

  it("matches a schema-qualified reference only to that schema's table", () => {
    expect(
      sql({
        "m.sql":
          "CREATE TABLE audit.users (id int PRIMARY KEY);\nCREATE TABLE s (user_id int REFERENCES auth.users (id));",
      }),
    ).toMatchObject({
      relations: [],
      notes: [
        "m.sql: a foreign key points to a table that is not in the files read",
      ],
    });
    // Without schemas anywhere, a qualifier is MySQL's database name.
    expect(
      sql({
        "m.sql":
          "CREATE TABLE users (id int PRIMARY KEY);\nCREATE TABLE s (user_id int REFERENCES shop.users (id));",
      }).relations,
    ).toEqual(["users zero-or-one--zero-or-many s: user_id"]);
  });

  it("drops a unique index only in its own schema or on its own table", () => {
    const tables = sql({
      "m.sql": [
        "CREATE TABLE a.t (x int); CREATE TABLE b.t (x int); CREATE TABLE p (x int); CREATE TABLE q (x int);",
        "CREATE UNIQUE INDEX t_x ON a.t (x); CREATE UNIQUE INDEX t_x ON b.t (x);",
        "CREATE UNIQUE INDEX ux ON p (x); CREATE UNIQUE INDEX ux ON q (x);",
        "DROP INDEX a.t_x; DROP INDEX ux ON p;",
      ].join("\n"),
    }).tables;
    expect(tables).toEqual([
      "a.t: x int null",
      "b.t: x int UK null",
      "p: x int null",
      "q: x int UK null",
    ]);
  });

  it("drops the foreign keys pointing at a table only when it is dropped with CASCADE", () => {
    const base =
      "CREATE TABLE a (id int PRIMARY KEY);\nCREATE TABLE b (a_id int NOT NULL REFERENCES a (id));\n";
    const rebuilt = "CREATE TABLE a (id int PRIMARY KEY);";
    // SQLite rebuilds a table under the same name; other tables' keys still point at it.
    expect(
      sql({ "m.sql": `${base}DROP TABLE a;\n${rebuilt}` }).relations,
    ).toEqual(["a one--zero-or-many b: a_id"]);
    expect(
      sql({ "m.sql": `${base}DROP TABLE a CASCADE;\n${rebuilt}` }).relations,
    ).toEqual([]);
    expect(
      sql({
        "m.sql": `${base}DROP TABLE a CASCADE;\n${rebuilt}\nALTER TABLE b ADD FOREIGN KEY (a_id) REFERENCES a (id);`,
      }).relations,
    ).toEqual(["a one--zero-or-many b: a_id"]);
  });

  it("reports a quote that is never closed and keeps what came before it", () => {
    expect(
      sql({
        "broken.sql":
          "CREATE TABLE ok (id int PRIMARY KEY);\nCREATE TABLE bad (name text DEFAULT 'oops);\nCREATE TABLE lost (id int);",
      }),
    ).toEqual({
      tables: ["ok: id int PK"],
      relations: [],
      notes: [
        "broken.sql: a string at line 2 is not closed, so the rest of the file was not read",
      ],
    });
  });
});
