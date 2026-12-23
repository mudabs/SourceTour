import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const mocks = vi.hoisted(() => ({
  objects: new Map<string, unknown>(),
  reads: [] as string[],
  getGithubData: vi.fn(),
  consumeGenerationRateLimit: vi.fn(),
  readTargetedFiles: vi.fn(),
}));

vi.mock("~/server/storage/r2", () => ({
  R2_REQUEST_TIMEOUT_MS: 1000,
  getJsonObject: async (bucket: string, key: string) => {
    mocks.reads.push(`${bucket}/${key}`);
    return structuredClone(mocks.objects.get(`${bucket}/${key}`) ?? null);
  },
  putJsonObject: async (bucket: string, key: string, value: unknown) => {
    mocks.objects.set(`${bucket}/${key}`, structuredClone(value));
  },
}));
vi.mock("~/server/http/request-credentials", () => ({
  resolveRequestCredentials: async (
    _request: Request,
    { githubPat }: { githubPat?: string },
  ) => ({ githubPat, githubStorageKey: githubPat }),
}));
vi.mock("~/server/generate/github", () => ({
  getGithubData: mocks.getGithubData,
}));
vi.mock("~/server/generate/source-context", () => ({
  fetchSourceContext: async ({
    selectedPaths,
  }: {
    selectedPaths: string[];
  }) => ({ text: selectedPaths.join("\n"), paths: selectedPaths }),
}));
vi.mock("~/server/generate/targeted-files", () => ({
  readTargetedFiles: mocks.readTargetedFiles,
}));
vi.mock("~/server/generate/rate-limit", () => ({
  consumeGenerationInfrastructureRateLimit: async () => ({ allowed: true }),
  consumeGenerationRateLimit: mocks.consumeGenerationRateLimit,
  getGenerationInfrastructureRateLimitMessage: () => "slow down",
  getGenerationRateLimitMessage: () => "slow down",
}));

import {
  DIAGRAM_KIND_OPTIONS,
  type DiagramKindResponse,
} from "~/features/diagram/kinds";
import { getPrivateLocation } from "~/server/storage/cache-key";
import { folderMindMap } from "./folder-mind-map";
import { handleDiagramKindRequest } from "./handler";
import {
  DIAGRAM_KINDS,
  kindLocation,
  type DiagramKindBuild,
  type DiagramKindDefinition,
} from "./kinds";

const SHA = "a".repeat(40);
const PUBLIC_MAP = "public-bucket/public/v1/acme/demo.json";

let build: DiagramKindBuild;
const testKind: DiagramKindDefinition = {
  id: "test",
  version: 1,
  usesModel: false,
  build: vi.fn(async ({ readSource }) => {
    await readSource(["src/a.ts"]);
    return build;
  }),
};
const kinds = new Map([[testKind.id, testKind]]);

function storeMap(key: string, generatedAt: string) {
  mocks.objects.set(key, {
    version: 1,
    visibility: key.startsWith("private") ? "private" : "public",
    username: "acme",
    repo: "demo",
    diagram: "flowchart TD\nA-->B",
    explanation: "",
    graph: null,
    generatedAt,
  });
}

async function call(
  body: Record<string, unknown>,
  using: ReadonlyMap<string, DiagramKindDefinition> = kinds,
): Promise<{ status: number; data: DiagramKindResponse & { error?: string } }> {
  const response = await handleDiagramKindRequest(
    new Request("https://gitdiagram.com/api/diagram-kind", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://gitdiagram.com",
        "Sec-Fetch-Site": "same-origin",
      },
      body: JSON.stringify({
        username: "acme",
        repo: "demo",
        kind: "test",
        ...body,
      }),
    }),
    using,
  );
  return { status: response.status, data: await response.json() };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  process.env.R2_PUBLIC_BUCKET = "public-bucket";
  process.env.R2_PRIVATE_BUCKET = "private-bucket";
  process.env.CACHE_KEY_SECRET = "secret";
  mocks.objects.clear();
  mocks.reads.length = 0;
  mocks.getGithubData.mockResolvedValue({
    ref: SHA,
    isPrivate: false,
    pathTypes: new Map([
      ["src", "tree"],
      ["src/a.ts", "blob"],
    ]),
  });
  build = {
    available: true,
    mermaid: "flowchart TD\n  a[A] --> b[B]",
    model: null,
    evidence: {
      a: ["src/a.ts", "src/a.ts", "invented.ts"],
      b: ["nope.ts"],
      c: ["src"],
    },
  };
  storeMap(PUBLIC_MAP, "2026-12-01T00:00:00.000Z");
});

describe("diagram kind requests", () => {
  it("generates, stores and reads back a kind with its provenance", async () => {
    expect(await call({ action: "read" })).toEqual({
      status: 200,
      data: { status: "missing" },
    });

    const made = await call({ action: "generate" });
    expect(made.status).toBe(200);
    expect(made.data).toMatchObject({
      status: "ready",
      stale: false,
      record: {
        kind: "test",
        version: 1,
        repository: "acme/demo",
        diagramGeneratedAt: "2026-12-01T00:00:00.000Z",
        ref: SHA,
        model: null,
        mermaid: build.available && build.mermaid,
        // The test kind writes no summary.
        summary: null,
        // Only files that exist in the repository count as evidence.
        evidence: {
          a: [
            {
              path: "src/a.ts",
              url: `https://github.com/acme/demo/blob/${SHA}/src/a.ts`,
            },
          ],
          // Folders link to GitHub's folder view.
          c: [
            {
              path: "src",
              url: `https://github.com/acme/demo/tree/${SHA}/src`,
            },
          ],
        },
      },
    });
    expect(
      mocks.objects.has("public-bucket/kind/v1/test/public/acme/demo.json"),
    ).toBe(true);
    // A kind that draws without a model does not spend the generation limit.
    expect(mocks.consumeGenerationRateLimit).not.toHaveBeenCalled();

    expect(await call({ action: "read" })).toEqual(made);
    expect(await call({ action: "generate" })).toEqual(made);
    expect(testKind.build).toHaveBeenCalledTimes(1);
  });

  it("marks a kind stale once the map is regenerated, and remakes it on request", async () => {
    await call({ action: "generate" });
    storeMap(PUBLIC_MAP, "2026-12-09T00:00:00.000Z");

    const read = await call({ action: "read" });
    expect(read.data).toMatchObject({
      status: "ready",
      stale: true,
      record: { diagramGeneratedAt: "2026-12-01T00:00:00.000Z" },
    });

    const remade = await call({ action: "generate" });
    expect(remade.data).toMatchObject({
      status: "ready",
      stale: false,
      record: { diagramGeneratedAt: "2026-12-09T00:00:00.000Z" },
    });
  });

  it.each([
    'flowchart TD\n  a -->|"x %%{init b"| c',
    'erDiagram\n  a["100%% x"] {\n    int id\n  }',
  ])(
    "offers only the affected diagram again when a saved label would be read as Mermaid syntax: %j",
    async (mermaid) => {
      await call({ action: "generate" });
      const key = "public-bucket/kind/v1/test/public/acme/demo.json";
      const other = "public-bucket/kind/v1/other/public/acme/demo.json";
      const saved = { ...(mocks.objects.get(key) as object), mermaid };
      mocks.objects.set(key, saved);
      mocks.objects.set(other, saved);

      expect((await call({ action: "read" })).data).toEqual({
        status: "missing",
      });
      expect(mocks.objects.get(key)).toEqual(saved);
      expect(testKind.build).toHaveBeenCalledTimes(1);

      // The same map and version, so without this check the bad copy would come back.
      expect((await call({ action: "generate" })).data).toMatchObject({
        status: "ready",
        record: { mermaid: build.available && build.mermaid },
      });
      expect(mocks.objects.get(other)).toEqual(saved);
      expect((await call({ action: "read" })).data.status).toBe("ready");
    },
  );

  it("keeps serving a saved diagram whose labels have a harmless percent sign", async () => {
    build = {
      available: true,
      mermaid: 'flowchart TD\n  a -->|"50% of %% x"| b',
      model: null,
      evidence: {},
    };
    await call({ action: "generate" });

    expect((await call({ action: "read" })).data.status).toBe("ready");
    expect((await call({ action: "generate" })).data.status).toBe("ready");
    expect(testKind.build).toHaveBeenCalledTimes(1);
  });

  it("reports a kind whose inputs are missing as not available and stores nothing", async () => {
    build = { available: false, reason: "No schema files were found." };

    expect(await call({ action: "generate" })).toEqual({
      status: 200,
      data: { status: "unavailable", reason: "No schema files were found." },
    });
    expect([...mocks.objects.keys()]).toEqual([PUBLIC_MAP]);
  });

  it.each([
    'flowchart TD\n  a[A]\n  click a "javascript:alert(1)"',
    '%%{init: {"securityLevel": "loose"}}%%\nflowchart TD\n  a[A]',
    "   ",
  ])("refuses Mermaid that fails the security checks: %j", async (mermaid) => {
    build = { available: true, mermaid, model: null, evidence: {} };

    expect((await call({ action: "generate" })).status).toBe(502);
    expect([...mocks.objects.keys()]).toEqual([PUBLIC_MAP]);
  });

  it("never serves a private repository's kind without the caller's token", async () => {
    mocks.objects.clear();
    const privateMap = getPrivateLocation("acme", "demo", "token");
    storeMap(
      `${privateMap.bucket}/${privateMap.artifactKey}`,
      "2026-12-01T00:00:00.000Z",
    );
    mocks.getGithubData.mockResolvedValue({
      ref: SHA,
      isPrivate: true,
      pathTypes: new Map(),
    });

    const made = await call({ action: "generate", github_pat: "token" });
    expect(made.data).toMatchObject({ status: "ready" });
    const kindKey = kindLocation(privateMap, "test");
    expect(mocks.objects.has(`${kindKey.bucket}/${kindKey.key}`)).toBe(true);

    mocks.reads.length = 0;
    for (const action of ["read", "generate"]) {
      expect((await call({ action })).status).toBe(404);
    }
    expect(mocks.reads.every((key) => key.startsWith("public-bucket/"))).toBe(
      true,
    );
  });

  it("does not store a repository that became private in the public namespace", async () => {
    mocks.getGithubData.mockResolvedValue({
      ref: SHA,
      isPrivate: true,
      pathTypes: new Map(),
    });

    expect(
      (await call({ action: "generate", github_pat: "token" })).status,
    ).toBe(403);
    expect([...mocks.objects.keys()]).toEqual([PUBLIC_MAP]);
  });

  it("counts a model-written kind against the generation limit", async () => {
    const modelKind = { ...testKind, usesModel: true };
    mocks.consumeGenerationRateLimit.mockResolvedValue({
      allowed: false,
      retryAfterSeconds: 60,
    });
    const response = await handleDiagramKindRequest(
      new Request("https://gitdiagram.com/api/diagram-kind", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://gitdiagram.com",
          "Sec-Fetch-Site": "same-origin",
        },
        body: JSON.stringify({
          username: "acme",
          repo: "demo",
          kind: "test",
          action: "generate",
        }),
      }),
      new Map([["test", modelKind]]),
    );
    expect(response.status).toBe(429);
  });

  it("makes the folder map from the repository re-read", async () => {
    const made = await call(
      { kind: "folders", action: "generate" },
      DIAGRAM_KINDS,
    );
    expect(made.data).toMatchObject({
      status: "ready",
      record: {
        kind: "folders",
        model: null,
        mermaid: "mindmap\n  root((acme/demo - 0 files))\n    f0[src - 1 file]",
        evidence: {
          f0: [{ url: `https://github.com/acme/demo/tree/${SHA}/src` }],
        },
      },
    });
    expect(DIAGRAM_KINDS.get("folders")).toBe(folderMindMap);
  });

  it("makes the deployment diagram from the targeted reader, with the caller's token", async () => {
    const github = {
      ref: SHA,
      isPrivate: false,
      pathTypes: new Map([["Dockerfile", "blob"]]),
    };
    mocks.getGithubData.mockResolvedValue(github);
    mocks.readTargetedFiles.mockResolvedValue({
      kind: "deployment",
      files: [{ path: "Dockerfile", text: "FROM nginx\n" }],
      skipped: [],
      treeTruncated: false,
    });
    const made = await call(
      { kind: "deployment", action: "generate", github_pat: "token" },
      DIAGRAM_KINDS,
    );
    expect(mocks.readTargetedFiles).toHaveBeenCalledWith(
      expect.objectContaining({
        username: "acme",
        repo: "demo",
        kind: "deployment",
        githubData: github,
        githubPat: "token",
      }),
    );
    expect(made.data).toMatchObject({
      status: "ready",
      record: {
        kind: "deployment",
        summary: "1 part from 1 deployment file.",
        evidence: {
          n0: [{ url: `https://github.com/acme/demo/blob/${SHA}/Dockerfile` }],
        },
      },
    });
  });

  it("has the class diagram read the files the map cites", async () => {
    mocks.consumeGenerationRateLimit.mockResolvedValue({ allowed: true });
    mocks.objects.set(PUBLIC_MAP, {
      ...(mocks.objects.get(PUBLIC_MAP) as object),
      graph: {
        groups: [],
        nodes: [{ path: "src/a.ts" }, { path: null }],
        edges: [],
      },
    });
    mocks.readTargetedFiles.mockResolvedValue({
      kind: "types",
      files: [{ path: "src/a.ts", text: "export class A { b = 1 }" }],
      skipped: [],
      treeTruncated: false,
    });
    const made = await call(
      { kind: "class", action: "generate" },
      DIAGRAM_KINDS,
    );
    expect(mocks.readTargetedFiles).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "types", cited: ["src/a.ts"] }),
    );
    expect(made.data).toMatchObject({
      status: "ready",
      record: { kind: "class", model: null },
    });
  });

  it("stores a kind's parts, cut to size", async () => {
    build = {
      available: true,
      mermaid: "flowchart TD\n  a[A] --> b[B]",
      model: null,
      evidence: {},
      parts: {
        a: {
          title: "T".repeat(500),
          lines: [...Array.from({ length: 100 }, (_, i) => `line ${i}`)],
        },
      },
    };
    const made = await call({ action: "generate" });
    const part =
      made.data.status === "ready" ? made.data.record.parts?.a : null;
    expect(part?.title).toHaveLength(240);
    expect(part?.title.endsWith("…")).toBe(true);
    expect(part?.lines).toHaveLength(80);
    expect(part?.lines[79]).toBe("line 79");
  });

  it("does not offer the story for a map made before stories, which the story route refuses", async () => {
    const storyKind: DiagramKindDefinition = {
      id: "test",
      version: 1,
      usesModel: true,
      readsStory: true,
      build: vi.fn(),
    };
    // The test map has no graph.
    expect(
      await call({ action: "read" }, new Map([[storyKind.id, storyKind]])),
    ).toEqual({
      status: 200,
      data: {
        status: "unavailable",
        reason:
          "This diagram starts from the map's story, and this map was made before stories; regenerate the map first.",
      },
    });
    expect(storyKind.build).not.toHaveBeenCalled();
  });

  it("asks for the story before a type drawn from it, without spending the limit, GitHub or the model", async () => {
    const storyKind: DiagramKindDefinition = {
      id: "test",
      version: 1,
      usesModel: true,
      readsStory: true,
      build: vi.fn(async ({ story }) => ({
        ...build,
        summary: story?.summary,
      })),
    };
    const using = new Map([[storyKind.id, storyKind]]);
    const STORY = "public-bucket/story/v1/public/acme/demo.json";
    mocks.objects.set(PUBLIC_MAP, {
      ...(mocks.objects.get(PUBLIC_MAP) as object),
      graph: { groups: [], nodes: [], edges: [] },
    });
    const missing = {
      status: 200,
      data: {
        status: "unavailable",
        story: "missing",
        reason:
          "This diagram starts from the map's story, and the map has no story yet.",
      },
    };
    expect(await call({ action: "read" }, using)).toEqual(missing);
    expect(await call({ action: "generate" }, using)).toEqual(missing);

    mocks.objects.set(STORY, {
      version: 1,
      diagramGeneratedAt: "2026-11-01T00:00:00.000Z",
      summary: "Old story.",
    });
    expect(await call({ action: "generate" }, using)).toMatchObject({
      data: { status: "unavailable", story: "stale" },
    });
    expect(storyKind.build).not.toHaveBeenCalled();
    expect(mocks.getGithubData).not.toHaveBeenCalled();
    expect(mocks.consumeGenerationRateLimit).not.toHaveBeenCalled();

    mocks.consumeGenerationRateLimit.mockResolvedValue({ allowed: true });
    mocks.objects.set(STORY, {
      version: 1,
      diagramGeneratedAt: "2026-12-01T00:00:00.000Z",
      summary: "Current story.",
    });
    expect(await call({ action: "read" }, using)).toEqual({
      status: 200,
      data: { status: "missing" },
    });
    const made = await call({ action: "generate" }, using);
    expect(made.data).toMatchObject({
      status: "ready",
      record: { summary: "Current story." },
    });

    // A stored copy is served without reading the story or calling the model again.
    mocks.objects.delete(STORY);
    mocks.reads.length = 0;
    expect(await call({ action: "read" }, using)).toEqual(made);
    expect(await call({ action: "generate" }, using)).toEqual(made);
    expect(mocks.reads).not.toContain(STORY);
    expect(storyKind.build).toHaveBeenCalledTimes(1);
  });

  it("rejects unknown kinds and requests without a map", async () => {
    expect((await call({ kind: "other", action: "read" })).status).toBe(404);
    mocks.objects.clear();
    expect((await call({ action: "read" })).status).toBe(404);
  });
});

describe("kind storage", () => {
  it("puts the kind in a prefix segment beside the map's namespace", () => {
    const privateMap = getPrivateLocation("acme", "demo", "token");
    const key = kindLocation(privateMap, "erd");
    expect(key.bucket).toBe("private-bucket");
    expect(key.key).toBe(
      privateMap.artifactKey.replace("private/v1/", "kind/v1/erd/private/"),
    );
    expect(() => kindLocation(privateMap, "../public")).toThrow(
      "Invalid diagram kind",
    );
    expect(() =>
      kindLocation(
        { ...privateMap, artifactKey: "other/acme/demo.json" },
        "erd",
      ),
    ).toThrow("Unexpected map key");
  });

  it("lists the same kinds on the server and on the page", () => {
    expect([...DIAGRAM_KINDS.keys()].sort()).toEqual(
      DIAGRAM_KIND_OPTIONS.map((option) => option.id).sort(),
    );
    for (const [id, definition] of DIAGRAM_KINDS) {
      expect(definition.id).toBe(id);
    }
  });
});
