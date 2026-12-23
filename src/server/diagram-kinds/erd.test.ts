import { readFileSync } from "node:fs";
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

import { sanitizeMermaidSourceForRender } from "~/features/diagram/mermaid-security";
import { validateMermaidSyntax } from "~/server/generate/mermaid";
import { buildErd, erToken, MAX_DRAWN_FIELDS, MAX_ENTITIES } from "./erd";
import { readOrmFiles } from "./erd-model";

const fixture = (name: string) =>
  readFileSync(
    new URL(`./__fixtures__/schema/${name}`, import.meta.url),
    "utf8",
  );

function read(
  files: Record<string, string>,
  extra: { skipped?: string[]; treeTruncated?: boolean } = {},
) {
  return {
    kind: "schema" as const,
    files: Object.entries(files).map(([path, text]) => ({ path, text })),
    skipped: (extra.skipped ?? []).map((path) => ({
      path,
      reason: "over-budget" as const,
    })),
    treeTruncated: extra.treeTruncated ?? false,
  };
}

async function ready(promise: ReturnType<typeof buildErd>) {
  const result = await promise;
  if (!result.available) throw new Error(result.reason);
  return result;
}

async function expectSafe(mermaid: string) {
  expect(sanitizeMermaidSourceForRender(mermaid)).toBe(mermaid);
  expect(await validateMermaidSyntax(mermaid)).toMatchObject({ valid: true });
}

beforeEach(() => mocks.generateStructuredOutput.mockReset());

describe("entity-relationship diagram", () => {
  it("draws a Prisma schema with keys, cardinality and each table's file", async () => {
    const result = await ready(
      buildErd({
        read: read({ "prisma/schema.prisma": fixture("schema.prisma") }),
      }),
    );
    expect(result.mermaid).toBe(
      [
        "erDiagram",
        '  e0["auth.User"] {',
        "    String id PK",
        "    String email UK",
        "    String managerId FK",
        "    Role role",
        "  }",
        '  e1["public.Profile"] {',
        "    String userId PK, FK",
        "    String bio",
        "  }",
        '  e2["public.Post"] {',
        "    Int id PK",
        "    String authorId FK",
        "    String slug",
        "    String tenant",
        "  }",
        '  e3["public.Group"] {',
        "    Int id PK",
        "  }",
        '  e4["public.Like"] {',
        "    Int postId PK, FK",
        "    String userId PK",
        "  }",
        '  e0 |o--o{ e0 : "manager"',
        '  e0 ||--o| e1 : "user"',
        '  e0 |o--o{ e2 : "author"',
        '  e2 ||--o{ e4 : "post"',
        '  e0 }o--o{ e3 : "groups"',
        '  e0 }o--o{ e0 : "Friends"',
      ].join("\n"),
    );
    expect(result).toMatchObject({
      model: null,
      summary: "5 tables and 6 relationships from 1 Prisma file.",
      evidence: { e0: ["prisma/schema.prisma"], r0: ["prisma/schema.prisma"] },
    });
    expect(result.parts?.e4).toEqual({
      title: "public.Like",
      lines: [
        "Parsed from prisma/schema.prisma.",
        "Primary key: postId, userId",
        "Fields (2):",
        "postId: Int (PK, FK)",
        "userId: String (PK)",
        "Relationships:",
        "zero or more public.Like per public.Post, exactly one public.Post per public.Like (post: postId)",
      ],
    });
    expect(result.parts?.e0?.lines).toContain("Table: users");
    expect(result.parts?.e2?.lines).toContain("Unique together: tenant, slug");
    await expectSafe(result.mermaid);
  });

  it("prefers Prisma over SQL, and a full SQL schema over migrations", async () => {
    const prismaFirst = await ready(
      buildErd({
        read: read({
          "prisma/schema.prisma": "model A {\n  id Int @id\n}\n",
          "prisma/migrations/1_init/migration.sql": "CREATE TABLE b (id int);",
        }),
      }),
    );
    expect(prismaFirst.summary).toBe(
      "1 table and 0 relationships from 1 Prisma file. 1 SQL file is not drawn; the Prisma schema describes the same database.",
    );
    const snapshotFirst = await ready(
      buildErd({
        read: read({
          "db/structure.sql": fixture("structure.sql"),
          "db/migrations/001.sql": "CREATE TABLE old (id int);",
        }),
      }),
    );
    expect(snapshotFirst.summary).toBe(
      "3 tables and 3 relationships from 1 SQL file. 1 migration is not replayed; structure.sql is the whole schema.",
    );
    expect(snapshotFirst.mermaid).not.toContain("old");
  });

  it("replays migrations oldest first and says when older ones were not read", async () => {
    const result = await ready(
      buildErd({
        // The reader lists migrations newest first.
        read: read(
          {
            "migrations/0002_add.sql":
              "ALTER TABLE users ADD COLUMN team_id int REFERENCES teams;\nALTER TABLE ghosts ADD COLUMN x int;",
            "migrations/0001_init.sql":
              "CREATE TABLE teams (id int PRIMARY KEY);\nCREATE TABLE users (id int PRIMARY KEY);",
          },
          { skipped: ["migrations/0000_ghosts.sql"] },
        ),
      }),
    );
    expect(result.mermaid).toContain('  e0 |o--o{ e1 : "team_id"');
    expect(result.summary).toBe(
      "2 tables and 1 relationship from 2 SQL files. 1 older migration was not read, so tables it created may be missing. In migrations/0002_add.sql, it changes a table created in no file read (ghosts).",
    );
  });

  it("keeps hostile names inside their labels and tokens", async () => {
    const result = await ready(
      buildErd({
        read: read({
          "schema.sql": [
            'CREATE TABLE "x""] {} e9 ||--|| e0 : ""pwn" ("PK" int PRIMARY KEY, "1st; drop" text, "fk" "weird type<>" NOT NULL, `end` int);',
            'CREATE TABLE "__proto__" (id int REFERENCES "x""] {} e9 ||--|| e0 : ""pwn");',
          ].join("\n"),
        }),
      }),
    );
    await expectSafe(result.mermaid);
    expect(result.mermaid).toContain("    int PK_\u2060 PK");
    expect(result.mermaid).toContain("    weird_type__\u2060 fk_\u2060");
    expect(result.mermaid).toContain("    text \u2060_1st__drop");
    expect(
      result.mermaid
        .split("\n")
        .filter((line) => /^ {2}e\d+ \S+--\S+ e\d+ : /.test(line)),
    ).toEqual(['  e0 |o--o{ e1 : "id"']);
  });

  it("keeps underscores that Mermaid would read as italics or bold", async () => {
    const result = await ready(
      buildErd({
        read: read({
          "schema.sql": [
            "CREATE TABLE __meta__ (_id_ _kind_ PRIMARY KEY, created_at int);",
            "CREATE TABLE note (_meta_ int REFERENCES __meta__);",
          ].join("\n"),
        }),
      }),
    );
    expect(result.mermaid).toBe(
      [
        "erDiagram",
        '  e0["\u2060__meta__\u2060"] {',
        "    \u2060_kind_\u2060 \u2060_id_\u2060 PK",
        "    int created_at",
        "  }",
        '  e1["note"] {',
        "    int \u2060_meta_\u2060 FK",
        "  }",
        '  e0 |o--o{ e1 : "\u2060_meta_\u2060"',
      ].join("\n"),
    );
    expect(JSON.stringify(result.parts)).not.toContain("\u2060");
    await expectSafe(result.mermaid);
  });

  it("caps tables and drawn fields, and lists every field in the panel", async () => {
    const columns = Array.from(
      { length: MAX_DRAWN_FIELDS + 5 },
      (_, i) => `c${i} int`,
    );
    const tables = Array.from(
      { length: MAX_ENTITIES + 3 },
      (_, i) =>
        `CREATE TABLE t${i} (${i === 0 ? columns.join(", ") : "id int"});`,
    );
    const result = await ready(
      buildErd({ read: read({ "schema.sql": tables.join("\n") }) }),
    );
    expect(result.mermaid.match(/^ {2}e\d+\[/gm)).toHaveLength(MAX_ENTITIES);
    expect(result.mermaid.match(/^ {4}int c\d+$/gm)).toHaveLength(
      MAX_DRAWN_FIELDS,
    );
    expect(result.parts?.e0?.lines).toContain(
      `Fields (${MAX_DRAWN_FIELDS + 5}):`,
    );
    expect(result.summary).toBe(
      `${MAX_ENTITIES} tables and 0 relationships from 1 SQL file; showing ${MAX_ENTITIES} of ${MAX_ENTITIES + 3}.`,
    );
  });

  it("says why it is not available", async () => {
    expect(await buildErd({ read: read({}) })).toEqual({
      available: false,
      reason: "No schema, migration or ORM model files were found.",
    });
    expect(
      await buildErd({ read: read({}, { skipped: ["a.prisma", "b.sql"] }) }),
    ).toEqual({
      available: false,
      reason: "2 schema files were found, but none could be read.",
    });
    expect(
      await buildErd({ read: read({ "prisma/schema.prisma": "model {" }) }),
    ).toEqual({
      available: false,
      reason:
        "1 schema file was read, but no table or model was found in them. Could not parse prisma/schema.prisma.",
    });
    expect(
      await buildErd({ read: read({ "queries/report.sql": "SELECT 1;" }) }),
    ).toEqual({
      available: false,
      reason:
        "1 schema file was read, but no table or model was found in them.",
    });
  });
});

describe("ORM model files read by a model", () => {
  const models = {
    "app/models.py": [
      "class Author(models.Model):",
      "    name = models.CharField(max_length=100)",
      "",
      "class Book(models.Model):",
      "    title = models.CharField(max_length=200)",
      "    author = models.ForeignKey(Author, null=True, on_delete=models.SET_NULL)",
      "    tags = models.ManyToManyField('Tag')",
      "",
      "class Tag(models.Model):",
      "    label = models.SlugField(unique=True)",
    ].join("\n"),
  };

  it("keeps entities, fields and relationships that the cited file names, and drops the rest", async () => {
    mocks.generateStructuredOutput.mockResolvedValue({
      output: {
        entities: [
          {
            name: "Author",
            file: "app/models.py",
            fields: [
              {
                name: "name",
                type: "CharField",
                primaryKey: false,
                unique: false,
                nullable: false,
              },
            ],
          },
          {
            name: "Book",
            file: "app/models.py",
            fields: [
              {
                name: "title",
                type: "CharField",
                primaryKey: false,
                unique: false,
                nullable: false,
              },
              {
                name: "author",
                type: "ForeignKey",
                primaryKey: false,
                unique: false,
                nullable: true,
              },
              {
                name: "isbn",
                type: "CharField",
                primaryKey: false,
                unique: true,
                nullable: false,
              },
            ],
          },
          {
            name: "Tag",
            file: "app/models.py",
            fields: [
              {
                name: "label",
                type: "SlugField",
                primaryKey: false,
                unique: true,
                nullable: null,
              },
            ],
          },
          { name: "Publisher", file: "app/models.py", fields: [] },
          { name: "Review", file: "app/other.py", fields: [] },
        ],
        relationships: [
          {
            from: "Book",
            to: "Author",
            kind: "many-to-one",
            fields: ["author"],
            label: "author",
            file: "app/models.py",
          },
          {
            from: "Book",
            to: "Tag",
            kind: "many-to-many",
            fields: [],
            label: "tags",
            file: "app/models.py",
          },
          {
            from: "Book",
            to: "Publisher",
            kind: "many-to-one",
            fields: ["publisher"],
            label: "publisher",
            file: "app/models.py",
          },
          {
            from: "Tag",
            to: "Author",
            kind: "many-to-one",
            fields: ["owner"],
            label: "owner",
            file: "app/models.py",
          },
        ],
      },
    });
    const signal = new AbortController().signal;
    const result = await ready(
      buildErd({
        read: read(models),
        readModelFiles: readOrmFiles({ apiKey: "key", signal }),
      }),
    );
    expect(mocks.generateStructuredOutput).toHaveBeenCalledWith(
      expect.objectContaining({
        model: "test-model",
        apiKey: "key",
        signal,
        userPrompt: `=== app/models.py ===\n${models["app/models.py"]}`,
      }),
    );
    expect(result.mermaid).toBe(
      [
        "erDiagram",
        '  e0["Author"] {',
        "    CharField name",
        "  }",
        '  e1["Book"] {',
        "    ForeignKey author FK",
        "    CharField title",
        "  }",
        '  e2["Tag"] {',
        "    SlugField label UK",
        "  }",
        '  e0 |o--o{ e1 : "author"',
        '  e2 }o--o{ e1 : "tags"',
      ].join("\n"),
    );
    expect(result).toMatchObject({
      model: "test-model",
      summary:
        "3 tables and 2 relationships from 1 ORM model file. Read by test-model from ORM model files, so check it against them. 4 parts it listed were dropped: the cited file did not name them.",
    });
    expect(result.parts?.e1?.lines[0]).toBe(
      "Read by test-model from app/models.py; check it against the file.",
    );
    await expectSafe(result.mermaid);
  });

  it("is not available when the model finds nothing the files back up", async () => {
    mocks.generateStructuredOutput.mockResolvedValue({
      output: {
        entities: [{ name: "Invented", file: "app/models.py", fields: [] }],
        relationships: [],
      },
    });
    expect(
      await buildErd({
        read: read(models),
        readModelFiles: readOrmFiles({ signal: new AbortController().signal }),
      }),
    ).toEqual({
      available: false,
      reason:
        "1 schema file was read, but no table or model was found in them. Read by test-model from ORM model files, so check it against them. 1 part it listed was dropped: the cited file did not name it.",
    });
  });

  it("drops a relationship its cited file does not declare", async () => {
    const field = (name: string) => ({
      name,
      type: "CharField",
      primaryKey: false,
      unique: false,
      nullable: false,
    });
    mocks.generateStructuredOutput.mockResolvedValue({
      output: {
        entities: [
          { name: "Author", file: "app/authors.py", fields: [field("name")] },
          { name: "Book", file: "app/books.py", fields: [field("title")] },
        ],
        relationships: [
          // authors.py never names Book; admin.py names both but defines neither.
          {
            from: "Book",
            to: "Author",
            kind: "many-to-many",
            fields: [],
            label: "authors",
            file: "app/authors.py",
          },
          {
            from: "Book",
            to: "Author",
            kind: "many-to-many",
            fields: [],
            label: "authors",
            file: "app/admin.py",
          },
        ],
      },
    });
    const result = await ready(
      buildErd({
        read: read({
          "app/authors.py":
            "class Author(models.Model):\n    name = models.CharField()",
          "app/books.py":
            "class Book(models.Model):\n    title = models.CharField()",
          "app/admin.py":
            "admin.site.register(Book)\nadmin.site.register(Author)",
        }),
        readModelFiles: readOrmFiles({ signal: new AbortController().signal }),
      }),
    );
    expect(result.mermaid).not.toContain("--");
    expect(result.summary).toContain("2 parts it listed were dropped");
  });

  it("calls no model when a schema was parsed", async () => {
    const result = await ready(
      buildErd({
        read: read({ ...models, "db/schema.sql": "CREATE TABLE t (id int);" }),
        readModelFiles: readOrmFiles({ signal: new AbortController().signal }),
      }),
    );
    expect(mocks.generateStructuredOutput).not.toHaveBeenCalled();
    expect(result.summary).toBe(
      "1 table and 0 relationships from 1 SQL file. 1 ORM model file is not read; the parsed schema is used.",
    );
  });
});

describe("ER tokens", () => {
  it.each([
    ["varchar(255)", "varchar(255)"],
    ["TEXT[]", "TEXT[]"],
    ["timestamp with time zone", "timestamp_with_time_zone"],
    ["public.citext", "public_citext"],
    ["numeric(10, 2)", "numeric(10__2)"],
    ["1st", "_1st"],
    ["pk", "pk_"],
    ["Uk", "Uk_"],
  ])("%s becomes %s", (input, output) => expect(erToken(input)).toBe(output));
});
