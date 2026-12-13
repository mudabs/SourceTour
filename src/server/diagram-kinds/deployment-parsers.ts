import "server-only";

import { parse as parseJsonc } from "jsonc-parser";
import { posix } from "node:path";
import { parse as parseToml } from "smol-toml";
import { parse as parseYaml, parseAllDocuments } from "yaml";

/**
 * Parses deployment files into parts and connections, without a model. Only names, images, ports, volumes,
 * bindings and platforms are kept: environment variables, `vars`, build arguments and secret data can hold
 * credentials and are never read into the diagram. Repository text is untrusted, so every value is checked for
 * its type and collected in Maps, never assigned into objects by its own key.
 */

export interface DeploymentNode {
  /** Identity across files: a Worker, bucket or platform named twice is one part. */
  key: string;
  label: string;
  details: string[];
  /** The file this part is read from. */
  file: string;
  storage?: boolean;
}

export interface DeploymentEdge {
  from: string;
  to: string;
  label: string;
  /** The file that states the connection. */
  file: string;
}

export class DeploymentGraph {
  readonly nodes = new Map<string, DeploymentNode>();
  readonly edges: DeploymentEdge[] = [];

  add(node: DeploymentNode): string {
    if (!this.nodes.has(node.key)) this.nodes.set(node.key, node);
    return node.key;
  }

  link(from: string, to: string, label: string, file: string): void {
    if (
      from !== to &&
      !this.edges.some(
        (edge) => edge.from === from && edge.to === to && edge.label === label,
      )
    )
      this.edges.push({ from, to, label, file });
  }
}

const YAML_OPTIONS = { merge: true, maxAliasCount: 100 } as const;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const entries = (value: unknown): [string, unknown][] =>
  isRecord(value) ? Object.entries(value) : [];
const text = (value: unknown): string | null =>
  typeof value === "string" && value.trim()
    ? value.trim()
    : typeof value === "number"
      ? String(value)
      : null;
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const at = (value: unknown, ...keys: string[]): unknown =>
  keys.reduce<unknown>(
    (current, key) =>
      isRecord(current) && Object.hasOwn(current, key)
        ? current[key]
        : undefined,
    value,
  );
const dir = (path: string) => posix.dirname(path);
const fileName = (path: string) => posix.basename(path);

function dockerfile(graph: DeploymentGraph, file: string, source: string) {
  const lines = source.replace(/\\\r?\n/g, " ").split(/\r?\n/);
  let base: string | null = null;
  const ports: string[] = [];
  for (const line of lines) {
    const [instruction, ...args] = line.trim().split(/\s+/);
    if (/^FROM$/i.test(instruction ?? ""))
      base = args.find((arg) => !arg.startsWith("--")) ?? base;
    if (/^EXPOSE$/i.test(instruction ?? "")) ports.push(...args);
  }
  graph.add({
    key: `docker:${file}`,
    label: dir(file) === "." ? "Docker image" : `Docker image (${dir(file)})`,
    details: [
      ...(base ? [`from ${base}`] : []),
      ...(ports.length ? [`port ${ports.join(", ")}`] : []),
    ],
    file,
  });
}

function composePort(value: unknown): string | null {
  if (isRecord(value)) {
    const target = text(value.target);
    const published = text(value.published);
    return target ? (published ? `${published}:${target}` : target) : null;
  }
  return text(value);
}

function compose(graph: DeploymentGraph, file: string, source: string) {
  const document = parseYaml(source, YAML_OPTIONS) as unknown;
  const named = new Set(entries(at(document, "volumes")).map(([name]) => name));
  for (const [name, service] of entries(at(document, "services"))) {
    const image = text(at(service, "image"));
    const build = at(service, "build");
    const context = text(build) ?? text(at(build, "context"));
    const ports = list(at(service, "ports"))
      .map(composePort)
      .filter((port): port is string => Boolean(port));
    const key = graph.add({
      key: `compose:${file}:${name}`,
      label: name,
      details: [
        image ? `image ${image}` : context ? `built from ${context}` : "",
        ports.length ? `ports ${ports.join(", ")}` : "",
      ].filter(Boolean),
      file,
    });
    if (context) {
      const built = posix.normalize(
        posix.join(
          dir(file),
          context,
          text(at(build, "dockerfile")) ?? "Dockerfile",
        ),
      );
      graph.link(key, `docker:${built}`, "built from", file);
    }
    const dependsOn = at(service, "depends_on");
    for (const dependency of Array.isArray(dependsOn)
      ? dependsOn.map(text)
      : entries(dependsOn).map(([dependency]) => dependency))
      if (dependency)
        graph.link(key, `compose:${file}:${dependency}`, "depends on", file);
    for (const volume of list(at(service, "volumes"))) {
      const source = text(at(volume, "source")) ?? text(volume)?.split(":")[0];
      if (source && named.has(source))
        graph.link(key, `volume:${file}:${source}`, "mounts", file);
    }
  }
  for (const name of named)
    graph.add({
      key: `volume:${file}:${name}`,
      label: name,
      details: ["volume"],
      file,
      storage: true,
    });
}

function wrangler(graph: DeploymentGraph, file: string, source: string) {
  const config = (
    /\.toml$/i.test(file) ? parseToml(source) : parseJsonc(source)
  ) as unknown;
  const name = text(at(config, "name")) ?? dir(file);
  const main = text(at(config, "main"));
  const worker = graph.add({
    key: `worker:${name}`,
    label: name,
    details: ["Cloudflare Worker", ...(main ? [`entry ${main}`] : [])],
    file,
  });
  const resource = (
    key: string,
    label: string,
    kind: string,
    edge: string,
    storage = true,
  ) => {
    graph.add({ key, label, details: [kind], file, storage });
    graph.link(worker, key, edge, file);
  };
  for (const kv of list(at(config, "kv_namespaces"))) {
    const binding = text(at(kv, "binding"));
    if (binding)
      resource(
        `cf:kv:${text(at(kv, "id")) ?? `${file}:${binding}`}`,
        binding,
        "KV namespace",
        "binds",
      );
  }
  for (const bucket of list(at(config, "r2_buckets"))) {
    const bucketName = text(at(bucket, "bucket_name"));
    if (bucketName)
      resource(`cf:r2:${bucketName}`, bucketName, "R2 bucket", "binds");
  }
  for (const database of list(at(config, "d1_databases"))) {
    const databaseName = text(at(database, "database_name"));
    if (databaseName)
      resource(`cf:d1:${databaseName}`, databaseName, "D1 database", "binds");
  }
  for (const object of list(at(config, "durable_objects", "bindings"))) {
    const className = text(at(object, "class_name"));
    const script = text(at(object, "script_name")) ?? name;
    if (className)
      resource(
        `cf:do:${script}:${className}`,
        className,
        "Durable Object",
        "binds",
        false,
      );
  }
  for (const producer of list(at(config, "queues", "producers"))) {
    const queue = text(at(producer, "queue"));
    if (queue) resource(`cf:queue:${queue}`, queue, "Queue", "sends to", false);
  }
  for (const consumer of list(at(config, "queues", "consumers"))) {
    const queue = text(at(consumer, "queue"));
    if (!queue) continue;
    graph.add({
      key: `cf:queue:${queue}`,
      label: queue,
      details: ["Queue"],
      file,
    });
    graph.link(`cf:queue:${queue}`, worker, "delivers to", file);
  }
  for (const service of list(at(config, "services"))) {
    const target = text(at(service, "service"));
    if (!target) continue;
    graph.add({
      key: `worker:${target}`,
      label: target,
      details: ["Cloudflare Worker"],
      file,
    });
    graph.link(worker, `worker:${target}`, "calls", file);
  }
}

const WORKLOADS = new Set([
  "Deployment",
  "StatefulSet",
  "DaemonSet",
  "Job",
  "CronJob",
]);

function kubernetes(graph: DeploymentGraph, file: string, source: string) {
  const services: { key: string; selector: [string, string][] }[] = [];
  const workloads: { key: string; labels: unknown }[] = [];
  for (const document of parseAllDocuments(source, YAML_OPTIONS)) {
    if (document.errors.length) throw document.errors[0];
    const resource = document.toJS({ maxAliasCount: 100 }) as unknown;
    const kind = text(at(resource, "kind"));
    const name = text(at(resource, "metadata", "name"));
    if (!kind || !name) continue;
    const namespace = text(at(resource, "metadata", "namespace")) ?? "default";
    const key = `k8s:${namespace}:${kind}:${name}`;
    if (WORKLOADS.has(kind)) {
      const pod =
        kind === "CronJob"
          ? at(resource, "spec", "jobTemplate", "spec", "template")
          : at(resource, "spec", "template");
      const containers = list(at(pod, "spec", "containers"));
      const images = containers
        .map((c) => text(at(c, "image")))
        .filter(Boolean);
      const ports = containers
        .flatMap((c) => list(at(c, "ports")))
        .map((port) => text(at(port, "containerPort")))
        .filter(Boolean);
      graph.add({
        key,
        label: name,
        details: [
          kind,
          ...(images.length ? [`image ${images.join(", ")}`] : []),
          ...(ports.length ? [`port ${ports.join(", ")}`] : []),
        ],
        file,
      });
      workloads.push({ key, labels: at(pod, "metadata", "labels") });
    } else if (kind === "Service") {
      const ports = list(at(resource, "spec", "ports"))
        .map((port) => text(at(port, "port")))
        .filter(Boolean);
      graph.add({
        key,
        label: name,
        details: [
          "Service",
          ...(ports.length ? [`port ${ports.join(", ")}`] : []),
        ],
        file,
      });
      const selector = entries(at(resource, "spec", "selector"))
        .map(([label, value]) => [label, text(value)] as const)
        .filter((pair): pair is [string, string] => pair[1] !== null);
      if (selector.length) services.push({ key, selector });
    } else if (kind === "Ingress") {
      const rules = list(at(resource, "spec", "rules"));
      const hosts = rules.map((rule) => text(at(rule, "host"))).filter(Boolean);
      graph.add({
        key,
        label: name,
        details: ["Ingress", ...(hosts.length ? [hosts.join(", ")] : [])],
        file,
      });
      for (const path of rules.flatMap((rule) =>
        list(at(rule, "http", "paths")),
      )) {
        const target =
          text(at(path, "backend", "service", "name")) ??
          text(at(path, "backend", "serviceName"));
        if (target)
          graph.link(
            key,
            `k8s:${namespace}:Service:${target}`,
            "routes to",
            file,
          );
      }
    }
    // Secrets and ConfigMaps hold values, not structure, and are never read.
  }
  for (const service of services)
    for (const workload of workloads)
      if (
        service.selector.every(
          ([label, value]) => text(at(workload.labels, label)) === value,
        )
      )
        graph.link(service.key, workload.key, "routes to", file);
}

const DEPLOY_TARGETS: [string, RegExp][] = [
  [
    "Cloudflare",
    /cloudflare\/(?:wrangler|pages)-action|\bwrangler\s+(?:deploy|publish|pages\s+deploy)\b/i,
  ],
  ["Vercel", /vercel-action|\bvercel\s+(?:deploy\b|--prod\b)/i],
  ["Netlify", /netlify\/actions|\bnetlify\s+deploy\b/i],
  ["Fly.io", /superfly\/flyctl-actions|\bfly(?:ctl)?\s+deploy\b/i],
  ["Railway", /\brailway\s+up\b/i],
  ["Kubernetes", /\bkubectl\s+apply\b|\bhelm\s+(?:upgrade|install)\b/i],
  ["Container registry", /docker\/build-push-action|\bdocker\s+push\b/i],
];

function workflow(
  graph: DeploymentGraph,
  file: string,
  source: string,
): boolean {
  const document = parseYaml(source, YAML_OPTIONS) as unknown;
  const targets = new Set<string>();
  for (const [, job] of entries(at(document, "jobs")))
    for (const step of list(at(job, "steps"))) {
      const command = `${text(at(step, "uses")) ?? ""}\n${text(at(step, "run")) ?? ""}`;
      for (const [target, pattern] of DEPLOY_TARGETS)
        if (pattern.test(command)) targets.add(target);
    }
  // A workflow that only checks the code says nothing about where it runs.
  if (!targets.size) return false;
  const triggers = at(document, "on");
  const on =
    text(triggers) ??
    (Array.isArray(triggers)
      ? triggers.map(text).filter(Boolean).join(", ")
      : entries(triggers)
          .map(([event]) => event)
          .join(", "));
  const key = graph.add({
    key: `workflow:${file}`,
    label: text(at(document, "name")) ?? fileName(file),
    details: ["GitHub Actions", ...(on ? [`on ${on}`] : [])],
    file,
  });
  for (const target of targets) {
    graph.add({
      key: `platform:${target}`,
      label: target,
      details: ["deploy target"],
      file,
    });
    graph.link(key, `platform:${target}`, "deploys to", file);
  }
  return true;
}

/** Platform files this diagram names but does not take apart. */
const PLATFORMS: [RegExp, string][] = [
  [/^vercel\.json$/i, "Vercel"],
  [/^netlify\.toml$/i, "Netlify"],
  [/^fly\.toml$/i, "Fly.io"],
  [/^render\.ya?ml$/i, "Render"],
  [/^railway\.(?:json|toml)$/i, "Railway"],
  [/^app\.ya?ml$/i, "Google App Engine"],
  [/^Procfile$/, "Procfile"],
  [/^serverless\.ya?ml$/i, "Serverless Framework"],
  // Chart templates are Go templates, not YAML; the chart is named, not taken apart.
  [/^Chart\.ya?ml$/, "Helm chart"],
];

/**
 * Adds one file's parts to the graph. "checks-only" is a CI workflow that deploys nothing; "unsupported" is a
 * format this diagram does not read.
 */
export function parseDeploymentFile(
  graph: DeploymentGraph,
  file: string,
  source: string,
): "drawn" | "checks-only" | "unsupported" {
  const name = fileName(file);
  // A manifest is Kubernetes whatever its name: `k8s/app.yaml` is not App Engine's `app.yaml`.
  const manifest =
    /\.ya?ml$/i.test(name) &&
    /^apiVersion:/m.test(source) &&
    /^kind:/m.test(source);
  const platform = manifest
    ? undefined
    : PLATFORMS.find(([pattern]) => pattern.test(name))?.[1];
  if (platform)
    graph.add({
      key: `platform:${platform}`,
      label: platform,
      details: [name],
      file,
    });
  else if (/^(?:[^/]+\.)?Dockerfile(?:\.[^/]+)?$/i.test(name))
    dockerfile(graph, file, source);
  else if (/^(?:docker-)?compose(?:\.[^/]+)?\.ya?ml$/i.test(name))
    compose(graph, file, source);
  else if (/^wrangler\.(?:toml|jsonc?)$/i.test(name))
    wrangler(graph, file, source);
  else if (/^\.github\/workflows\/[^/]+\.ya?ml$/i.test(file))
    return workflow(graph, file, source) ? "drawn" : "checks-only";
  else if (/\.ya?ml$/i.test(name)) kubernetes(graph, file, source);
  else return "unsupported";
  return "drawn";
}
