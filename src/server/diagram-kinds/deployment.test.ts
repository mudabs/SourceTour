import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { sanitizeMermaidSourceForRender } from "~/features/diagram/mermaid-security";
import { validateMermaidSyntax } from "~/server/generate/mermaid";
import { buildDeploymentDiagram, MAX_DEPLOYMENT_NODES } from "./deployment";

const SHA = "a".repeat(40);

function build(
  files: Record<string, string>,
  extra: { skipped?: number; treeTruncated?: boolean } = {},
) {
  return buildDeploymentDiagram({
    repository: "acme/shop",
    ref: SHA,
    read: {
      kind: "deployment",
      files: Object.entries(files).map(([path, text]) => ({ path, text })),
      skipped: Array.from({ length: extra.skipped ?? 0 }, (_, i) => ({
        path: `more/${i}/Dockerfile`,
        reason: "over-budget" as const,
      })),
      treeTruncated: extra.treeTruncated ?? false,
    },
  });
}

function ready(result: ReturnType<typeof build>) {
  if (!result.available) throw new Error(result.reason);
  return result;
}

/** Each drawn part as "label | detail | …", and each arrow as "from -label-> to", by part label. */
function shape(mermaid: string) {
  const labels = new Map<string, string>();
  for (const [, id, text] of mermaid.matchAll(
    /^\s+(n\d+)\[\(?"([^"]*)"\)?\]$/gm,
  ))
    labels.set(id!, text!.split("<br/>").join(" | "));
  const arrows = [
    ...mermaid.matchAll(/^\s+(n\d+) -->\|"([^"]*)"\| (n\d+)$/gm),
  ].map(
    ([, from, label, to]) =>
      `${labels.get(from!)!.split(" | ")[0]} -${label}-> ${labels.get(to!)!.split(" | ")[0]}`,
  );
  return { parts: [...labels.values()], arrows };
}

async function expectSafe(mermaid: string) {
  expect(sanitizeMermaidSourceForRender(mermaid)).toBe(mermaid);
  expect(await validateMermaidSyntax(mermaid)).toMatchObject({ valid: true });
}

describe("deployment diagram", () => {
  it("draws compose services, their image, ports, volumes and dependencies", async () => {
    const result = ready(
      build({
        Dockerfile:
          "FROM node:22 AS build\nRUN npm ci\nFROM node:22-slim\nARG NPM_TOKEN=secret-arg\nENV API_KEY=secret-env\nEXPOSE 3000 9229/tcp\n",
        "docker-compose.yml": [
          "x-common: &common",
          "  restart: always",
          "services:",
          "  web:",
          "    <<: *common",
          "    build: .",
          '    ports: ["8080:3000"]',
          "    depends_on: [db]",
          "    environment:",
          "      DATABASE_URL: postgres://user:hunter2@db/shop",
          "  db:",
          "    image: postgres:16",
          "    ports:",
          "      - target: 5432",
          "        published: 5433",
          "    volumes:",
          "      - pgdata:/var/lib/postgresql/data",
          "      - ./init.sql:/docker-entrypoint-initdb.d/init.sql",
          "volumes:",
          "  pgdata:",
        ].join("\n"),
      }),
    );
    expect(shape(result.mermaid)).toEqual({
      parts: [
        "Docker image | from node:22-slim | port 3000, 9229/tcp",
        "web | built from . | ports 8080:3000",
        "db | image postgres:16 | ports 5433:5432",
        "pgdata | volume",
      ],
      arrows: [
        "web -built from-> Docker image",
        "web -depends on-> db",
        "db -mounts-> pgdata",
      ],
    });
    expect(result.mermaid).toContain('subgraph f1["docker-compose.yml"]');
    expect(result.mermaid).toContain(
      `click n1 "https://github.com/acme/shop/blob/${SHA}/docker-compose.yml"`,
    );
    expect(result.evidence).toMatchObject({
      n0: ["Dockerfile"],
      n1: ["docker-compose.yml"],
      e0: ["docker-compose.yml"],
    });
    expect(result.summary).toBe("4 parts from 2 deployment files.");
    expect(result.mermaid).not.toMatch(/secret|hunter2|DATABASE_URL|NPM_TOKEN/);
    await expectSafe(result.mermaid);
  });

  it("draws Kubernetes workloads, services and ingress across documents, never secrets", async () => {
    const result = ready(
      build({
        "k8s/app.yaml": [
          "apiVersion: apps/v1",
          "kind: Deployment",
          "metadata: { name: api, namespace: shop }",
          "spec:",
          "  template:",
          "    metadata: { labels: { app: api, tier: web } }",
          "    spec:",
          "      containers:",
          "        - name: api",
          "          image: ghcr.io/acme/api:1.2",
          "          ports: [{ containerPort: 8080 }]",
          "---",
          "apiVersion: v1",
          "kind: Service",
          "metadata: { name: api, namespace: shop }",
          "spec: { selector: { app: api }, ports: [{ port: 80 }] }",
          "---",
          "apiVersion: networking.k8s.io/v1",
          "kind: Ingress",
          "metadata: { name: public, namespace: shop }",
          "spec:",
          "  rules:",
          "    - host: shop.example.com",
          "      http:",
          "        paths:",
          "          - backend: { service: { name: api } }",
          "---",
          "apiVersion: v1",
          "kind: Secret",
          "metadata: { name: api-keys, namespace: shop }",
          "data: { token: c2VjcmV0 }",
        ].join("\n"),
      }),
    );
    expect(shape(result.mermaid)).toEqual({
      parts: [
        "api | Deployment | image ghcr.io/acme/api:1.2 | port 8080",
        "api | Service | port 80",
        "public | Ingress | shop.example.com",
      ],
      arrows: ["public -routes to-> api", "api -routes to-> api"],
    });
    expect(result.mermaid).not.toMatch(/api-keys|c2VjcmV0/);
    await expectSafe(result.mermaid);
  });

  it("draws Workers with their bindings from TOML and JSONC, and names Vercel", async () => {
    const result = ready(
      build({
        "wrangler.toml": [
          'name = "api"',
          'main = "src/index.ts"',
          "[vars]",
          'API_SECRET = "do-not-draw"',
          "[[kv_namespaces]]",
          'binding = "CACHE"',
          'id = "abc123"',
          "[[r2_buckets]]",
          'binding = "FILES"',
          'bucket_name = "shop-files"',
          "[[d1_databases]]",
          'binding = "DB"',
          'database_name = "shop"',
          "[[queues.producers]]",
          'binding = "JOBS"',
          'queue = "jobs"',
          "[[services]]",
          'binding = "AUTH"',
          'service = "auth"',
        ].join("\n"),
        "workers/auth/wrangler.jsonc": [
          "{",
          "  // The auth Worker; see https://developers.cloudflare.com/workers/",
          '  "name": "auth",',
          '  "main": "src/index.ts", /* entry */',
          '  "r2_buckets": [{ "binding": "FILES", "bucket_name": "shop-files" }],',
          '  "queues": { "consumers": [{ "queue": "jobs" }] },',
          "}",
        ].join("\n"),
        "vercel.json": '{ "crons": [] }',
      }),
    );
    expect(shape(result.mermaid)).toEqual({
      parts: [
        "api | Cloudflare Worker | entry src/index.ts",
        "CACHE | KV namespace",
        "shop-files | R2 bucket",
        "shop | D1 database",
        "jobs | Queue",
        "auth | Cloudflare Worker",
        "Vercel | vercel.json",
      ],
      arrows: [
        "api -binds-> CACHE",
        "api -binds-> shop-files",
        "api -binds-> shop",
        "api -sends to-> jobs",
        "api -calls-> auth",
        "auth -binds-> shop-files",
        "jobs -delivers to-> auth",
      ],
    });
    // A Worker or bucket named in two files is one part, under the file that names it first.
    expect(result.mermaid).not.toContain("workers/auth/wrangler.jsonc");
    expect(result.mermaid).not.toContain("do-not-draw");
    await expectSafe(result.mermaid);
  });

  it("draws where CI deploys, and says which workflows only check the code", async () => {
    const result = ready(
      build({
        ".github/workflows/deploy.yml": [
          "name: Deploy",
          "on: push",
          "env: { CLOUDFLARE_API_TOKEN: secret-token }",
          "jobs:",
          "  ship:",
          "    steps:",
          "      - uses: cloudflare/wrangler-action@v3",
          "      - run: docker push ghcr.io/acme/api",
        ].join("\n"),
        ".github/workflows/ci.yml": [
          "name: CI",
          "on: [push, pull_request]",
          "jobs:",
          "  test:",
          "    steps:",
          "      - run: npm test",
        ].join("\n"),
      }),
    );
    expect(shape(result.mermaid)).toEqual({
      parts: [
        "Deploy | GitHub Actions | on push",
        "Cloudflare | deploy target",
        "Container registry | deploy target",
      ],
      arrows: [
        "Deploy -deploys to-> Cloudflare",
        "Deploy -deploys to-> Container registry",
      ],
    });
    expect(result.summary).toBe(
      "3 parts from 1 deployment file. 1 CI workflow only checks the code and deploys nothing, so it is not drawn.",
    );
    expect(result.mermaid).not.toContain("secret-token");
  });

  it("keeps hostile names inside their labels", async () => {
    const hostile = 'x"] --> evil["`#;&<b>|';
    const result = ready(
      build({
        "compose.yaml": [
          "services:",
          `  '${hostile.replaceAll("'", "''")}':`,
          `    image: '${hostile.replaceAll("'", "''")}'`,
          "  __proto__:",
          "    image: proto",
          "  constructor:",
          "    depends_on: [__proto__]",
        ].join("\n"),
      }),
    );
    await expectSafe(result.mermaid);
    expect(result.mermaid).not.toMatch(/evil\["|`|<b>|&|#|;/);
    expect(shape(result.mermaid).arrows).toEqual([
      "constructor -depends on-> __proto__",
    ]);
  });

  it("reports files it cannot parse instead of failing", () => {
    const bomb = [
      "a: &a [x, x, x, x, x, x, x, x, x, x]",
      ...Array.from(
        { length: 12 },
        (_, i) =>
          `${String.fromCharCode(98 + i)}: &${String.fromCharCode(98 + i)} [${Array(
            10,
          )
            .fill(`*${String.fromCharCode(97 + i)}`)
            .join(", ")}]`,
      ),
      "services: { web: { image: nginx } }",
    ].join("\n");
    const result = ready(
      build({
        "docker-compose.yml": bomb,
        "helm/shop/templates/deployment.yaml":
          'kind: Deployment\nmetadata:\n  name: {{ .Values.name }}\n  labels: {{- include "labels" . | nindent 4 }}\n',
        Dockerfile: "FROM nginx\n",
      }),
    );
    expect(result.summary).toBe(
      "1 part from 1 deployment file. Could not parse docker-compose.yml, helm/shop/templates/deployment.yaml.",
    );
  });

  it("caps the parts and says how many there were", () => {
    const services = Array.from(
      { length: MAX_DEPLOYMENT_NODES + 10 },
      (_, i) => `  s${i}: { image: app }`,
    );
    const result = ready(
      build({ "compose.yml": ["services:", ...services].join("\n") }),
    );
    expect(shape(result.mermaid).parts).toHaveLength(MAX_DEPLOYMENT_NODES);
    expect(result.summary).toBe(
      `${MAX_DEPLOYMENT_NODES} parts from 1 deployment file; showing ${MAX_DEPLOYMENT_NODES} of ${MAX_DEPLOYMENT_NODES + 10}.`,
    );
  });

  it("says what was found when it cannot draw anything", () => {
    expect(build({})).toEqual({
      available: false,
      reason: "No deployment or infrastructure files were found.",
    });
    expect(build({}, { skipped: 2 })).toEqual({
      available: false,
      reason: "2 deployment files were found, but none could be read.",
    });
    expect(
      build(
        { "infra/main.tf": 'resource "x" "y" {}' },
        { treeTruncated: true },
      ),
    ).toEqual({
      available: false,
      reason:
        "1 deployment files were read, but none describes a part this diagram draws. Not drawn, in a format this diagram does not read: infra/main.tf. GitHub listed only part of the repository, so some files may be missing.",
    });
  });
});
