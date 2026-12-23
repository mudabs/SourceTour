import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { GithubData, SourceBlob } from "./github";
import {
  MAX_TARGETED_FILE_BYTES,
  TARGETED_BUDGETS,
  readTargetedFiles,
  selectTargetedFiles,
} from "./targeted-files";

vi.mock("../github-auth", () => ({
  getGitHubApiHeaders: async ({ githubPat }: { githubPat?: string }) => ({
    Authorization: `Bearer ${githubPat ?? "public-server-token"}`,
  }),
}));
afterEach(() => vi.unstubAllGlobals());

const blobHash = (text: string) =>
  createHash("sha1")
    .update(`blob ${Buffer.byteLength(text)}\0`)
    .update(text)
    .digest("hex");

function blobs(paths: string[], size = 100): Map<string, SourceBlob> {
  return new Map(paths.map((path) => [path, { sha: "a".repeat(40), size }]));
}

/** A repository whose files hold `contents`, with matching blob hashes. */
function repo(
  contents: Record<string, string>,
  extra: Partial<GithubData> = {},
): GithubData {
  const paths = Object.keys(contents);
  return {
    defaultBranch: "main",
    ref: "main",
    fileTree: paths.join("\n"),
    readme: "",
    isPrivate: false,
    stargazerCount: 0,
    pathTypes: new Map(paths.map((path) => [path, "blob"])),
    sourceBlobs: new Map(
      paths.map((path) => [
        path,
        {
          sha: blobHash(contents[path]!),
          size: Buffer.byteLength(contents[path]!),
        },
      ]),
    ),
    ...extra,
  };
}

const selected = (
  kind: Parameters<typeof selectTargetedFiles>[0],
  paths: string[],
) => selectTargetedFiles(kind, blobs(paths)).selected;

describe("targeted file selectors", () => {
  it("finds schemas, models and migrations, newest migration first", () => {
    expect(
      selected("schema", [
        "src/index.ts",
        "prisma/migrations/20240101_init/migration.sql",
        "prisma/migrations/20240301_orders/migration.sql",
        "src/models/order.ts",
        "app/models.py",
        "src/user.entity.ts",
        "db/seed.sql",
        "db/schema.sql",
        "prisma/schema.prisma",
        "examples/blog/schema.prisma",
        "test/fixtures/schema.sql",
        ".env",
      ]),
    ).toEqual([
      "prisma/schema.prisma",
      "db/schema.sql",
      "app/models.py",
      "src/user.entity.ts",
      "src/models/order.ts",
      "prisma/migrations/20240301_orders/migration.sql",
      "prisma/migrations/20240101_init/migration.sql",
      // Seeds and queries come after the migrations.
      "db/seed.sql",
    ]);
  });

  it("finds deployment config and CI workflows, not samples or editor containers", () => {
    expect(
      selected("deployment", [
        "Dockerfile",
        "apps/web/Dockerfile",
        "docker-compose.yml",
        "wrangler.toml",
        "vercel.json",
        "helm/shop/Chart.yaml",
        "k8s/base/deployment.yaml",
        ".github/workflows/ci.yml",
        "infra/main.tf",
        "src/server.ts",
        "examples/docker-compose.yml",
        ".devcontainer/Dockerfile",
        ".github/dependabot.yml",
      ]).sort(),
    ).toEqual(
      [
        "Dockerfile",
        "apps/web/Dockerfile",
        "docker-compose.yml",
        "wrangler.toml",
        "vercel.json",
        "helm/shop/Chart.yaml",
        "k8s/base/deployment.yaml",
        ".github/workflows/ci.yml",
        "infra/main.tf",
      ].sort(),
    );
  });

  it("finds type declaration files, not tests of them", () => {
    expect(
      selected("types", [
        "src/types.ts",
        "src/user.types.ts",
        "src/types/index.ts",
        "global.d.ts",
        "src/domain/order.ts",
        "src/schemas/user.ts",
        "src/app.ts",
        "test/types.ts",
        "src/types.test.ts",
        "src/types.md",
      ]),
    ).toEqual([
      "global.d.ts",
      "src/types.ts",
      "src/user.types.ts",
      "src/types/index.ts",
      "src/domain/order.ts",
      "src/schemas/user.ts",
    ]);
  });

  it("finds files named like models after those in type folders, not generated ones", () => {
    expect(
      selected("types", [
        "app/models.py",
        "app/user.entity.ts",
        "app/order-schema.ts",
        "app/remodel.py",
        "app/models_test.go",
        "app/domain/order.py",
        "app/types/user_pb2.py",
        "app/types/api.generated.ts",
        "generated/models.py",
      ]),
    ).toEqual([
      "app/domain/order.py",
      "app/models.py",
      "app/order-schema.ts",
      "app/user.entity.ts",
    ]);
  });

  it("adds the files the map cites after the matches, smallest first, whatever the map's order", () => {
    const sha = "a".repeat(40);
    const tree = new Map([
      ["app/types.py", { sha, size: 900 }],
      ["app/service.py", { sha, size: 300 }],
      ["app/web/jobs.py", { sha, size: 200 }],
      ["app/web/app.py", { sha, size: 200 }],
      ["app/uncited.py", { sha, size: 100 }],
      ["app/client_secret.py", { sha, size: 100 }],
      ["tests/test_app.py", { sha, size: 100 }],
      ["app/user_pb2.py", { sha, size: 100 }],
      ["app/README.md", { sha, size: 100 }],
      ["package.json", { sha, size: 100 }],
    ]);
    const cited = [
      ...[...tree.keys()].filter((path) => path !== "app/uncited.py"),
      "app/service.py",
      // A folder, and a file that is gone.
      "app/web",
      "app/gone.py",
    ];
    const expected = [
      "app/types.py",
      "app/web/app.py",
      "app/web/jobs.py",
      "app/service.py",
    ];
    for (const order of [cited, [...cited].reverse()])
      expect(selectTargetedFiles("types", tree, order)).toEqual({
        selected: expected,
        skipped: [],
      });
    expect(selectTargetedFiles("types", tree).selected).toEqual([
      "app/types.py",
    ]);
  });

  it("holds the budget with cited files and reports those left out", () => {
    const { files } = TARGETED_BUDGETS.types;
    const cited = Array.from(
      { length: files + 5 },
      (_, i) => `app/part${String(i).padStart(2, "0")}.py`,
    );
    const result = selectTargetedFiles(
      "types",
      blobs(["app/types.py", ...cited]),
      cited,
    );
    expect(result.selected).toHaveLength(files);
    expect(result.selected[0]).toBe("app/types.py");
    expect(result.skipped).toHaveLength(6);
    const large = selectTargetedFiles("types", blobs(cited, 100_000), cited);
    expect(large.selected).toHaveLength(3);
  });

  it("finds state machines, reducers, stores and enums, not storage modules", () => {
    expect(
      selected("state", [
        "src/auth.machine.ts",
        "src/features/cart/cartSlice.ts",
        "src/store/index.ts",
        "src/reducers/user.ts",
        "src/enums.ts",
        "src/app.tsx",
        "src/store.test.ts",
        "src/server/storage/quota-store.ts",
        "src/restore.ts",
        "src/virtualMachinery.ts",
        "src/app/api/state/route.ts",
      ]),
    ).toEqual([
      "src/auth.machine.ts",
      "src/features/cart/cartSlice.ts",
      "src/reducers/user.ts",
      "src/store/index.ts",
      "src/enums.ts",
    ]);
  });

  it("ranks the newest migration first, however deep it sits", () => {
    const flat = Array.from(
      { length: TARGETED_BUDGETS.schema.files },
      (_, i) => `db/migrations/20240101_${String(i).padStart(2, "0")}.sql`,
    );
    const newest = "db/migrations/20250101_next/migration.sql";
    const result = selectTargetedFiles("schema", blobs([...flat, newest]));
    expect(result.selected[0]).toBe(newest);
    expect(result.skipped).toEqual([
      { path: "db/migrations/20240101_00.sql", reason: "over-budget" },
    ]);
  });

  it("gives the same list whatever order the tree lists files in", () => {
    const paths = [
      "a/migrations/x.model.ts",
      "b/other/w.model.ts",
      "c/migrations/y.model.ts",
      "d/other/v.model.ts",
    ];
    const orders = [
      paths,
      [...paths].reverse(),
      [paths[1]!, paths[3]!, paths[0]!, paths[2]!],
      [paths[2]!, paths[0]!, paths[3]!, paths[1]!],
    ].map((order) => selected("schema", order));
    for (const order of orders) expect(order).toEqual(orders[0]);
    expect(orders[0]).toEqual([
      "c/migrations/y.model.ts",
      "a/migrations/x.model.ts",
      "b/other/w.model.ts",
      "d/other/v.model.ts",
    ]);
  });

  it("never picks secrets, even when the name matches a selector", () => {
    expect(
      selected("deployment", [
        "docker-compose.secrets.yml",
        "deploy/credentials.yaml",
        "k8s/private-key.yaml",
      ]),
    ).toEqual([]);
  });

  it("holds the file budget on a large repository and reports the rest", () => {
    const paths = Array.from(
      { length: 3000 },
      (_, i) => `db/migrations/${String(i).padStart(5, "0")}_step.sql`,
    );
    const result = selectTargetedFiles("schema", blobs(paths, 1_000));
    expect(result.selected).toHaveLength(TARGETED_BUDGETS.schema.files);
    expect(result.selected[0]).toBe("db/migrations/02999_step.sql");
    expect(result.skipped).toHaveLength(3000 - TARGETED_BUDGETS.schema.files);
    expect(new Set(result.skipped.map((s) => s.reason))).toEqual(
      new Set(["over-budget"]),
    );
  });

  it("holds the byte budget and skips files too large to read", () => {
    const sha = "a".repeat(40);
    const result = selectTargetedFiles(
      "deployment",
      new Map([
        ["Dockerfile", { sha, size: MAX_TARGETED_FILE_BYTES + 1 }],
        ["docker-compose.yml", { sha, size: 150_000 }],
        ["vercel.json", { sha, size: 60_000 }],
        ["fly.toml", { sha, size: 40_000 }],
      ]),
    );
    expect(result.selected).toEqual(["docker-compose.yml", "fly.toml"]);
    expect(result.skipped).toEqual([
      { path: "Dockerfile", reason: "too-large" },
      { path: "vercel.json", reason: "over-budget" },
    ]);
  });
});

describe("targeted file reader", () => {
  const compose = "services:\n  web:\n    build: .\n";
  const dockerfile = "FROM node:22\n";

  it("reads the files the map cites, and no others", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("class A: pass\n")),
    );
    const result = await readTargetedFiles({
      username: "acme",
      repo: "shop",
      githubData: repo({
        "app/service.py": "class A: pass\n",
        "app/other.py": "class A: pass\n",
      }),
      kind: "types",
      cited: ["app/service.py"],
    });
    expect(result.files).toEqual([
      { path: "app/service.py", text: "class A: pass\n" },
    ]);
  });

  it("reads public files from the CDN without credentials or redirects", async () => {
    const fetchMock = vi.fn(
      async (url: string, _init: RequestInit) =>
        new Response(url.endsWith("Dockerfile") ? dockerfile : compose),
    );
    vi.stubGlobal("fetch", fetchMock);
    const result = await readTargetedFiles({
      username: "acme",
      repo: "shop",
      githubData: repo({
        "docker-compose.yml": compose,
        Dockerfile: dockerfile,
        "src/index.ts": "x",
      }),
      kind: "deployment",
    });
    expect(result).toEqual({
      kind: "deployment",
      files: [
        { path: "Dockerfile", text: dockerfile },
        { path: "docker-compose.yml", text: compose },
      ],
      skipped: [],
      treeTruncated: false,
    });
    expect(fetchMock.mock.calls.map(([url]) => url).sort()).toEqual([
      "https://raw.githubusercontent.com/acme/shop/main/Dockerfile",
      "https://raw.githubusercontent.com/acme/shop/main/docker-compose.yml",
    ]);
    for (const [, init] of fetchMock.mock.calls) {
      expect(init).toMatchObject({ redirect: "manual", cache: "no-store" });
      expect(init.headers).toBeUndefined();
    }
  });

  it("does not follow a redirect", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(null, {
          status: 302,
          headers: { location: "https://evil.example/Dockerfile" },
        }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const result = await readTargetedFiles({
      username: "acme",
      repo: "shop",
      githubData: repo({ Dockerfile: dockerfile }),
      kind: "deployment",
    });
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(result.files).toEqual([]);
    expect(result.skipped).toEqual([
      { path: "Dockerfile", reason: "unreadable" },
    ]);
  });

  it("rejects a file that is larger in transit than one file may be", async () => {
    // Under the map reader's limit, so only this reader's own limit rejects it.
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("x".repeat(MAX_TARGETED_FILE_BYTES + 1))),
    );
    const result = await readTargetedFiles({
      username: "acme",
      repo: "shop",
      githubData: repo({ Dockerfile: dockerfile }),
      kind: "deployment",
    });
    expect(result.skipped).toEqual([
      { path: "Dockerfile", reason: "unreadable" },
    ]);
  });

  it("never fetches a file the tree says is too large", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const result = await readTargetedFiles({
      username: "acme",
      repo: "shop",
      githubData: {
        ...repo({}),
        sourceBlobs: blobs(["Dockerfile"], MAX_TARGETED_FILE_BYTES + 1),
      },
      kind: "deployment",
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.skipped).toEqual([
      { path: "Dockerfile", reason: "too-large" },
    ]);
  });

  it("reports a file whose content no longer matches the tree", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("FROM other\n")),
    );
    const result = await readTargetedFiles({
      username: "acme",
      repo: "shop",
      githubData: { ...repo({ Dockerfile: dockerfile }), treeTruncated: true },
      kind: "deployment",
    });
    expect(result).toMatchObject({
      files: [],
      skipped: [{ path: "Dockerfile", reason: "changed" }],
      treeTruncated: true,
    });
  });

  it("rejects a private file that is larger in transit than one file may be", async () => {
    const large = "x".repeat(MAX_TARGETED_FILE_BYTES + 1);
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              encoding: "base64",
              content: Buffer.from(large).toString("base64"),
              size: Buffer.byteLength(large),
            }),
          ),
      ),
    );
    const result = await readTargetedFiles({
      username: "acme",
      repo: "shop",
      // The hash matches and the tree claims a small file, so only the size limit can reject it.
      githubData: {
        ...repo({}, { isPrivate: true }),
        sourceBlobs: new Map([
          ["Dockerfile", { sha: blobHash(large), size: 100 }],
        ]),
      },
      kind: "deployment",
      githubPat: "caller-token",
    });
    expect(result.skipped).toEqual([
      { path: "Dockerfile", reason: "unreadable" },
    ]);
  });

  it("reads private files through the API with the caller's token only", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const githubData = repo({ Dockerfile: dockerfile }, { isPrivate: true });
    await expect(
      readTargetedFiles({
        username: "acme",
        repo: "shop",
        githubData,
        kind: "deployment",
      }),
    ).rejects.toThrow("A GitHub token is required");
    expect(fetchMock).not.toHaveBeenCalled();

    fetchMock.mockImplementation(
      async () =>
        new Response(
          JSON.stringify({
            encoding: "base64",
            content: Buffer.from(dockerfile).toString("base64"),
            size: Buffer.byteLength(dockerfile),
          }),
        ),
    );
    const result = await readTargetedFiles({
      username: "acme",
      repo: "shop",
      githubData,
      kind: "deployment",
      githubPat: "caller-token",
    });
    expect(result.files).toEqual([{ path: "Dockerfile", text: dockerfile }]);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      `https://api.github.com/repos/acme/shop/git/blobs/${blobHash(dockerfile)}`,
    );
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({
      redirect: "manual",
      headers: { Authorization: "Bearer caller-token" },
    });
  });
});
