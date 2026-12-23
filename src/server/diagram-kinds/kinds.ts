import "server-only";

import type { GithubData } from "~/server/generate/github";
import type { SourceContext } from "~/server/generate/source-context";
import type {
  TargetedFiles,
  TargetedKind,
} from "~/server/generate/targeted-files";
import type { StorageLocation } from "~/server/storage/cache-key";
import type { DiagramKindPart } from "~/features/diagram/kinds";
import type { DiagramArtifact } from "~/server/storage/types";
import type { DiagramStory } from "~/server/story/story";
import { activity } from "./activity";
import { c4Container } from "./c4-container";
import { c4Context } from "./c4-context";
import { classDiagram } from "./class-diagram";
import { dataFlow } from "./data-flow";
import { deployment } from "./deployment";
import { erd } from "./erd";
import { folderMindMap } from "./folder-mind-map";
import { importGraph } from "./import-graph";
import { sequence } from "./sequence";
import { stateMachine } from "./state-machine";
import { useCase } from "./use-case";

interface DiagramKindInput {
  /** owner/repo */
  repository: string;
  /** The stored architecture map. */
  map: DiagramArtifact;
  /** The repository as read now, with the caller's token. */
  github: GithubData;
  /**
   * Reads these files with the caller's token, as the generator does: `paths` are excerpted, `referencePaths` are
   * read in full only for the import lists.
   */
  readSource: (
    paths: string[],
    referencePaths?: string[],
  ) => Promise<SourceContext>;
  /**
   * Reads the files of one kind the map's reader skips (`targeted-files.ts`), with the caller's token, and then the
   * `cited` source files the budget has room for.
   */
  readTargeted: (
    kind: TargetedKind,
    cited?: readonly string[],
  ) => Promise<TargetedFiles>;
  /** The map's current story, for types that read it; null for the others. */
  story: DiagramStory | null;
  apiKey?: string;
  signal: AbortSignal;
}

export type DiagramKindBuild =
  | {
      available: true;
      mermaid: string;
      model: string | null;
      /** A few sentences on what this diagram shows for the repository. */
      summary?: string;
      /** Repository paths each element comes from, keyed by element id. */
      evidence: Record<string, string[]>;
      /** What the page shows when an element is selected, keyed by element id; only for kinds that have more to say. */
      parts?: Record<string, DiagramKindPart>;
    }
  /** The repository lacks what this type is drawn from. */
  | { available: false; reason: string };

export interface DiagramKindDefinition {
  /** Lowercase letters, digits and dashes; it is part of the storage key. */
  id: string;
  /** Raise it when the output changes so stored copies are made again. */
  version: number;
  /** Model-written types count against the generation rate limit. */
  usesModel: boolean;
  /** Types drawn from the map's story; without a current story they are not available and the page offers to make it. */
  readsStory?: boolean;
  build: (input: DiagramKindInput) => Promise<DiagramKindBuild>;
}

/** Every diagram type the server can make; it matches `DIAGRAM_KIND_OPTIONS`. */
export const DIAGRAM_KINDS: ReadonlyMap<string, DiagramKindDefinition> =
  new Map([
    [folderMindMap.id, folderMindMap],
    [importGraph.id, importGraph],
    [c4Context.id, c4Context],
    [c4Container.id, c4Container],
    [deployment.id, deployment],
    [erd.id, erd],
    [dataFlow.id, dataFlow],
    [sequence.id, sequence],
    [activity.id, activity],
    [useCase.id, useCase],
    [stateMachine.id, stateMachine],
    [classDiagram.id, classDiagram],
  ]);

export const DIAGRAM_KIND_ID = /^[a-z][a-z0-9-]*$/;

/**
 * A kind lives beside the map it was built from, in the same bucket and namespace, so a private map's kinds stay
 * private. The kind is a prefix segment, never a suffix on the repository name, so no repository name can reach
 * another repository's or another kind's object.
 */
export function kindLocation(
  location: StorageLocation,
  kind: string,
): { bucket: string; key: string } {
  if (!DIAGRAM_KIND_ID.test(kind)) {
    throw new Error(`Invalid diagram kind: ${kind}`);
  }
  const prefix = /^(public|private)\/v1\//.exec(location.artifactKey);
  if (!prefix) {
    // Never fall back to the map's own key.
    throw new Error(`Unexpected map key: ${location.artifactKey}`);
  }
  return {
    bucket: location.bucket,
    key: `kind/v1/${kind}/${prefix[1]}/${location.artifactKey.slice(prefix[0].length)}`,
  };
}
