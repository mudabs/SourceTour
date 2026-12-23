import "server-only";

import { z } from "zod";

import type {
  DiagramKindPart,
  DiagramKindRecord,
  DiagramKindResponse,
} from "~/features/diagram/kinds";
import { sanitizeMermaidSourceForRender } from "~/features/diagram/mermaid-security";
import { getGithubData } from "~/server/generate/github";
import {
  consumeGenerationInfrastructureRateLimit,
  consumeGenerationRateLimit,
  getGenerationInfrastructureRateLimitMessage,
  getGenerationRateLimitMessage,
} from "~/server/generate/rate-limit";
import { fetchSourceContext } from "~/server/generate/source-context";
import { readTargetedFiles } from "~/server/generate/targeted-files";
import {
  credentialSchema,
  githubRepoSchema,
  githubUsernameSchema,
} from "~/server/generate/types";
import { getClientIp } from "~/server/http/client-ip";
import { resolveRequestCredentials } from "~/server/http/request-credentials";
import {
  jsonErrorResponse,
  NO_STORE_RESPONSE_HEADERS,
  parseSameOriginJsonRequest,
} from "~/server/http/same-origin-json";
import { getStoredDiagramArtifact } from "~/server/storage/artifact-store";
import { getJsonObject, putJsonObject } from "~/server/storage/r2";
import {
  isCurrentStory,
  storyLocation,
  type DiagramStory,
} from "~/server/story/story";
import {
  DIAGRAM_KIND_ID,
  kindLocation,
  type DiagramKindDefinition,
} from "./kinds";
import { hasUnsafePercent } from "./mermaid-text";

const MAX_KIND_REQUEST_BYTES = 4 * 1024;
const requestSchema = z.strictObject({
  username: githubUsernameSchema,
  repo: githubRepoSchema,
  kind: z.string().regex(DIAGRAM_KIND_ID).max(40),
  /** "read" returns a stored copy; "generate" makes one when there is none or it is stale. */
  action: z.enum(["read", "generate"]),
  github_pat: credentialSchema.optional(),
});

function pathUrl(
  username: string,
  repo: string,
  ref: string,
  path: string,
  type: "blob" | "tree",
): string {
  const encode = (value: string) =>
    value.split("/").map(encodeURIComponent).join("/");
  return `https://github.com/${encodeURIComponent(username)}/${encodeURIComponent(repo)}/${type}/${encode(ref)}/${encode(path)}`;
}

/** At most this many selectable parts, lines per part and characters per line are stored. */
const MAX_PARTS = 200;
const MAX_PART_LINES = 80;
const MAX_PART_LINE = 240;

/** A kind's selectable parts, cut to a stored size; the page shows them as plain text. */
function boundedParts(
  parts: Record<string, DiagramKindPart>,
): Record<string, DiagramKindPart> {
  const cut = (text: string) =>
    text.length > MAX_PART_LINE ? `${text.slice(0, MAX_PART_LINE - 1)}…` : text;
  return Object.fromEntries(
    Object.entries(parts)
      .slice(0, MAX_PARTS)
      .map(([id, part]) => [
        id,
        {
          title: cut(part.title),
          lines: part.lines.slice(0, MAX_PART_LINES).map(cut),
        },
      ]),
  );
}

function reply(body: DiagramKindResponse): Response {
  return Response.json(body, { headers: NO_STORE_RESPONSE_HEADERS });
}

/** Makes or returns one diagram type for a repository, with the story route's limits and visibility rules. */
export async function handleDiagramKindRequest(
  request: Request,
  kinds: ReadonlyMap<string, DiagramKindDefinition>,
): Promise<Response> {
  const parsed = await parseSameOriginJsonRequest(request, {
    schema: requestSchema,
    maxBytes: MAX_KIND_REQUEST_BYTES,
    crossOriginError: "Cross-origin diagram requests are not allowed.",
  });
  if (!parsed.success) {
    return parsed.response;
  }
  const { username, repo, action } = parsed.data;
  const definition = kinds.get(parsed.data.kind);
  if (!definition) {
    return jsonErrorResponse("Unknown diagram type.", 404);
  }

  let credentials: Awaited<ReturnType<typeof resolveRequestCredentials>>;
  let stored: Awaited<ReturnType<typeof getStoredDiagramArtifact>>;
  try {
    credentials = await resolveRequestCredentials(request, {
      githubPat: parsed.data.github_pat,
    });
    // Without the caller's token only the public namespace is read.
    stored = await getStoredDiagramArtifact({
      username,
      repo,
      githubPat: credentials.githubStorageKey,
    });
  } catch {
    return jsonErrorResponse("The diagram is temporarily unavailable.", 503);
  }
  if (!stored) {
    return jsonErrorResponse(
      "Make the architecture map first; other diagrams build on it.",
      404,
    );
  }
  const { artifact, location } = stored;
  const where = kindLocation(location, definition.id);

  let existing: DiagramKindRecord | null = null;
  try {
    existing = await getJsonObject<DiagramKindRecord>(where.bucket, where.key);
  } catch {
    // An unreadable copy is made again below.
  }
  // A copy Mermaid would misread counts as not made, so only that diagram is made again.
  if (
    existing?.version === definition.version &&
    !hasUnsafePercent(existing.mermaid)
  ) {
    const stale = existing.diagramGeneratedAt !== artifact.generatedAt;
    if (action === "read" || !stale) {
      return reply({ status: "ready", stale, record: existing });
    }
  }

  // A type drawn from the story needs one made for this map; without it nothing else is spent.
  let story: DiagramStory | null = null;
  if (definition.readsStory) {
    // The story route refuses a map without parts and connections, so offering the story would only fail.
    if (!artifact.graph) {
      return reply({
        status: "unavailable",
        reason:
          "This diagram starts from the map's story, and this map was made before stories; regenerate the map first.",
      });
    }
    const where = storyLocation(location);
    const stored = await getJsonObject<DiagramStory>(
      where.bucket,
      where.key,
    ).catch(() => null);
    if (!isCurrentStory(stored, artifact.generatedAt)) {
      return reply({
        status: "unavailable",
        story: stored ? "stale" : "missing",
        reason: stored
          ? "This diagram starts from the map's story, and the story was made for an earlier version of the map."
          : "This diagram starts from the map's story, and the map has no story yet.",
      });
    }
    story = stored;
  }
  if (action === "read") {
    return reply({ status: "missing" });
  }

  const clientIp = getClientIp(request);
  const infrastructure = await consumeGenerationInfrastructureRateLimit({
    clientIp,
  });
  if (!infrastructure.allowed) {
    return jsonErrorResponse(
      getGenerationInfrastructureRateLimitMessage(
        infrastructure.retryAfterSeconds,
      ),
      429,
    );
  }
  if (definition.usesModel && !credentials.apiKey?.trim()) {
    const limit = await consumeGenerationRateLimit({ clientIp });
    if (!limit.allowed) {
      return jsonErrorResponse(
        getGenerationRateLimitMessage(limit.retryAfterSeconds),
        429,
      );
    }
  }

  const startedAt = Date.now();
  try {
    const github = await getGithubData(
      username,
      repo,
      credentials.githubPat,
      request.signal,
    );
    if (github.isPrivate && location.visibility !== "private") {
      return jsonErrorResponse(
        "This repository is private; its diagrams are kept only with your GitHub token.",
        403,
      );
    }
    const build = await definition.build({
      repository: `${username}/${repo}`,
      map: artifact,
      github,
      readSource: (paths, referencePaths) =>
        fetchSourceContext({
          username,
          repo,
          githubData: github,
          selectedPaths: paths,
          referencePaths,
          githubPat: credentials.githubPat,
          signal: request.signal,
        }),
      readTargeted: (kind, cited) =>
        readTargetedFiles({
          username,
          repo,
          githubData: github,
          kind,
          cited,
          githubPat: credentials.githubPat,
          signal: request.signal,
        }),
      story,
      apiKey: credentials.apiKey,
      signal: request.signal,
    });
    if (!build.available) {
      return reply({ status: "unavailable", reason: build.reason });
    }
    if (
      !build.mermaid.trim() ||
      sanitizeMermaidSourceForRender(build.mermaid) !== build.mermaid
    ) {
      throw new Error("The diagram failed the Mermaid safety checks.");
    }
    const evidence: DiagramKindRecord["evidence"] = {};
    for (const [element, paths] of Object.entries(build.evidence)) {
      const known = [...new Set(paths)].filter((path) =>
        github.pathTypes.has(path),
      );
      if (known.length > 0) {
        evidence[element] = known.map((path) => ({
          path,
          url: pathUrl(
            username,
            repo,
            github.ref,
            path,
            github.pathTypes.get(path) ?? "blob",
          ),
        }));
      }
    }
    const record: DiagramKindRecord = {
      kind: definition.id,
      version: definition.version,
      repository: `${username}/${repo}`,
      diagramGeneratedAt: artifact.generatedAt,
      generatedAt: new Date().toISOString(),
      ref: github.ref,
      model: build.model,
      mermaid: build.mermaid,
      summary: build.summary?.trim().slice(0, 600) || null,
      evidence,
      ...(build.parts ? { parts: boundedParts(build.parts) } : {}),
    };
    await putJsonObject(where.bucket, where.key, record);
    console.info(
      JSON.stringify({
        event: "diagram_kind.generated",
        kind: definition.id,
        visibility: location.visibility,
        elapsed_ms: Date.now() - startedAt,
      }),
    );
    return reply({ status: "ready", stale: false, record });
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "diagram_kind.failed",
        kind: definition.id,
        visibility: location.visibility,
        error: error instanceof Error ? error.message.slice(0, 300) : "unknown",
      }),
    );
    return jsonErrorResponse(
      "The diagram could not be made right now. Please try again.",
      502,
    );
  }
}
