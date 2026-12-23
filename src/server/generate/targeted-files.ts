import { getGitHubApiHeaders } from "../github-auth";
import type { GithubData, SourceBlob } from "./github";
import {
  isArchitectureSource,
  isSensitivePath,
  isSourceFile,
} from "./repository-context";
import { readBlob, readPublicSource } from "./source-context";

/**
 * Files some diagrams need and the architecture map's reader skips or ranks low: schemas and migrations, deployment
 * config, type declarations and state code. Chosen by path from the tree, never by reading widely; the class and
 * state selectors only name candidates, which their diagrams still have to parse. A diagram may add files the map
 * cites, which are read with what the budget has left.
 */
export type TargetedKind = "schema" | "deployment" | "types" | "state";

type SkipReason =
  /** Past the kind's file or byte budget. */
  | "over-budget"
  /** Larger than one file may be. */
  | "too-large"
  /** Moved since the tree was read (its content no longer matches). */
  | "changed"
  /** Not readable: missing, redirected, binary, oversized in transit, or out of time. */
  | "unreadable";

export interface TargetedFiles {
  kind: TargetedKind;
  /** In rank order. */
  files: { path: string; text: string }[];
  skipped: { path: string; reason: SkipReason }[];
  /** The tree was cut short by GitHub, so matching files may be missing. */
  treeTruncated: boolean;
}

export const MAX_TARGETED_FILE_BYTES = 200_000;
export const TARGETED_BUDGETS: Record<
  TargetedKind,
  { files: number; bytes: number }
> = {
  schema: { files: 20, bytes: 400_000 },
  deployment: { files: 25, bytes: 200_000 },
  types: { files: 25, bytes: 300_000 },
  state: { files: 20, bytes: 200_000 },
};

const READ_CONCURRENCY = 6;
const READ_DEADLINE_MS = 12_000;
const GIT_SHA = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;

// Tests, samples, docs and build output describe other code; migrations and CI config are kept, unlike the map's
// reader. Dot folders other than `.github` hold editor and tool settings.
const SKIPPED =
  /(?:^|\/)(?:tests?|__tests__|__mocks__|mocks?|testdata|fixtures?|e2e|cypress|examples?|samples?|demos?|docs?|documentation|stories|storybook|vendor|third_party|node_modules|dist|build|out|generated|\.(?!github\/)[^/]+)\//i;
const TEST_FILE =
  /(?:\.test|\.spec|_test|\.stories)\.[^/]+$|(?:^|\/)test_[^/]+$/i;
export const MIGRATION = /(?:^|\/)migrations?\//i;

// A whole word of the file name: `auth.machine.ts` and `cartSlice.ts`, not `restore.ts`. "store" alone also names
// storage modules (`quota-store.ts`), so only a file or folder called that counts.
const MACHINE =
  /(?:^|[._-])(?:[Mm]achine|[Ss]tatechart|[Ff]sm)s?\.[^.]+$|[a-z0-9](?:Machine|Statechart|Fsm)s?\.[^.]+$/;
const REDUCER =
  /(?:^|[._-])(?:[Rr]educer|[Ss]lice)s?\.[^.]+$|[a-z0-9](?:Reducer|Slice)s?\.[^.]+$/;
/** Source files, without the tests, samples and generated code the map's reader leaves out. */
const mayDeclareTypes = (path: string) =>
  isSourceFile(path) && isArchitectureSource(path);

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const fileName = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** How useful a path is for the kind; 0 means it does not match. */
const SCORES: Record<TargetedKind, (path: string) => number> = {
  schema: (path) => {
    const file = fileName(path);
    if (/\.prisma$/i.test(file)) return 100;
    if (/^(?:schema\.rb|structure\.sql|schema\.sql)$/i.test(file)) return 90;
    if (/(?:^|\/)(?:db|database|drizzle)\/schema\.[cm]?[jt]s$/i.test(path))
      return 85;
    if (/^models\.py$/i.test(file) || /\.(?:entity|model)\.[jt]s$/i.test(file))
      return 70;
    if (/(?:^|\/)(?:models|entities)\/[^/]+$/i.test(path) && isSourceFile(path))
      return 60;
    // Migrations before other SQL, such as seeds and queries.
    if (/\.sql$/i.test(file)) return MIGRATION.test(path) ? 40 : 30;
    return 0;
  },
  deployment: (path) => {
    const file = fileName(path);
    if (/^(?:[^/]+\.)?Dockerfile(?:\.[^/]+)?$/i.test(file)) return 90;
    if (/^(?:docker-)?compose(?:\.[^/]+)?\.ya?ml$/i.test(file)) return 90;
    if (/^wrangler\.(?:toml|jsonc?)$/i.test(file)) return 85;
    if (
      /^(?:vercel\.json|netlify\.toml|fly\.toml|render\.ya?ml|railway\.(?:json|toml)|app\.ya?ml|Procfile|serverless\.ya?ml)$/i.test(
        file,
      )
    )
      return 80;
    if (/^Chart\.ya?ml$/.test(file)) return 70;
    if (
      /(?:^|\/)(?:k8s|kubernetes|helm|charts|manifests|deploy(?:ment)?s?)\/(?:.+\/)?[^/]+\.ya?ml$/i.test(
        path,
      )
    )
      return 60;
    if (/^\.github\/workflows\/[^/]+\.ya?ml$/i.test(path)) return 50;
    if (/\.tf$/i.test(file)) return 50;
    return 0;
  },
  types: (path) => {
    if (!mayDeclareTypes(path)) return 0;
    const file = fileName(path);
    if (/^types?\.[^/]+$|\.types?\.[^/]+$|\.d\.ts$/i.test(file)) return 80;
    if (/(?:^|\/)types?\/[^/]+$/i.test(path)) return 80;
    if (/(?:^|\/)(?:models?|entities|domain)\/[^/]+$/i.test(path)) return 60;
    if (/(?:^|\/)(?:interfaces|schemas?)\/[^/]+$/i.test(path)) return 50;
    // `models.py`, `user.entity.ts`, `order-schema.ts`, in any folder.
    if (
      /(?:^|[._-])(?:models?|schemas?|entit(?:y|ies)|interfaces?|dtos?|enums?|domain)\.[^.]+$/i.test(
        file,
      )
    )
      return 40;
    return 0;
  },
  state: (path) => {
    if (!isSourceFile(path)) return 0;
    const file = fileName(path);
    if (MACHINE.test(file)) return 80;
    if (REDUCER.test(file)) return 70;
    if (/(?:^|\/)(?:stores?|machines?|reducers?)\/[^/]+$/i.test(path))
      return 60;
    if (/^stores?\.[^.]+$/i.test(file)) return 55;
    if (/^(?:enums?|status(?:es)?|states?)\.[^.]+$/i.test(file)) return 50;
    return 0;
  },
};

/**
 * Picks the files to read for a kind, best first, within its budgets, from the tree's regular files (`sourceBlobs`)
 * and their recorded sizes, before anything is fetched. Secrets are never picked. `cited` are source files the map
 * names: they come after every match, the smallest first so that more of them fit, whatever order the map has them
 * in. Same tree and same cited files, same list.
 */
export function selectTargetedFiles(
  kind: TargetedKind,
  blobs: ReadonlyMap<string, SourceBlob>,
  cited: readonly string[] = [],
): { selected: string[]; skipped: { path: string; reason: SkipReason }[] } {
  const score = SCORES[kind];
  const named = new Set(cited.filter(mayDeclareTypes));
  const ranked = [...blobs.keys()]
    .filter(
      (path) =>
        !isSensitivePath(path) && !SKIPPED.test(path) && !TEST_FILE.test(path),
    )
    .map((path) => ({
      path,
      score: score(path),
      migration: MIGRATION.test(path),
      depth: path.split("/").length,
    }))
    .filter(({ path, score }) => score > 0 || named.has(path))
    // Score, then migrations as one group: the newest first whatever their depth, since they describe the schema
    // as it is now; other files shallowest first, then by name. Code-unit order, so the list does not depend on
    // the runtime's locale or on the order the tree lists files in.
    .sort(
      (a, b) =>
        b.score - a.score ||
        (a.score ? 0 : blobs.get(a.path)!.size - blobs.get(b.path)!.size) ||
        Number(b.migration) - Number(a.migration) ||
        (a.migration
          ? compare(b.path, a.path)
          : a.depth - b.depth || compare(a.path, b.path)),
    );

  const budget = TARGETED_BUDGETS[kind];
  const selected: string[] = [];
  const skipped: { path: string; reason: SkipReason }[] = [];
  let bytes = 0;
  for (const { path } of ranked) {
    const size = blobs.get(path)!.size;
    if (size > MAX_TARGETED_FILE_BYTES) {
      skipped.push({ path, reason: "too-large" });
    } else if (selected.length >= budget.files || bytes + size > budget.bytes) {
      skipped.push({ path, reason: "over-budget" });
    } else {
      selected.push(path);
      bytes += size;
    }
  }
  return { selected, skipped };
}

/**
 * Reads the files `selectTargetedFiles` picks, with the map reader's safeguards: public repositories from the CDN
 * without credentials, private ones through the API with the caller's token; no redirect followed; each file's
 * size bounded and its Git blob hash checked. Never executes or caches repository content.
 */
export async function readTargetedFiles(params: {
  username: string;
  repo: string;
  githubData: GithubData;
  kind: TargetedKind;
  /** Source files the map names, to read as well when the budget allows. */
  cited?: readonly string[];
  githubPat?: string;
  signal?: AbortSignal;
}): Promise<TargetedFiles> {
  params.signal?.throwIfAborted();
  const { githubData } = params;
  if (githubData.isPrivate && !params.githubPat?.trim())
    throw new Error(
      "A GitHub token is required to analyze a private repository.",
    );
  const blobs = githubData.sourceBlobs ?? new Map<string, SourceBlob>();
  const { selected, skipped } = selectTargetedFiles(
    params.kind,
    blobs,
    params.cited,
  );
  const deadline = AbortSignal.timeout(READ_DEADLINE_MS);
  const signal = params.signal
    ? AbortSignal.any([params.signal, deadline])
    : deadline;
  const headers = githubData.isPrivate
    ? await getGitHubApiHeaders({ githubPat: params.githubPat })
    : {};

  const texts = new Map<string, string>();
  const failed = new Map<string, SkipReason>();
  let next = 0;
  await Promise.all(
    Array.from({ length: READ_CONCURRENCY }, async () => {
      while (next < selected.length) {
        const path = selected[next++]!;
        const blob = blobs.get(path)!;
        if (signal.aborted || !GIT_SHA.test(blob.sha)) {
          failed.set(path, "unreadable");
          continue;
        }
        try {
          const read = githubData.isPrivate
            ? await readBlob({
                username: params.username,
                repo: params.repo,
                path,
                blob,
                headers,
                signal,
                maxBytes: MAX_TARGETED_FILE_BYTES,
              })
            : await readPublicSource({
                username: params.username,
                repo: params.repo,
                branch: githubData.ref,
                path,
                blob,
                signal,
                maxBytes: MAX_TARGETED_FILE_BYTES,
              });
          if (read === "changed") failed.set(path, "changed");
          else if (read) texts.set(path, read.text);
          else failed.set(path, "unreadable");
        } catch {
          failed.set(path, "unreadable");
        }
      }
    }),
  );
  params.signal?.throwIfAborted();

  return {
    kind: params.kind,
    files: selected
      .filter((path) => texts.has(path))
      .map((path) => ({ path, text: texts.get(path)! })),
    skipped: [
      ...selected
        .filter((path) => failed.has(path))
        .map((path) => ({ path, reason: failed.get(path)! })),
      ...skipped,
    ],
    treeTruncated: githubData.treeTruncated === true,
  };
}
