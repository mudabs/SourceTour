"use client";

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import dynamic from "next/dynamic";
import type { DiagramStreamState } from "~/features/diagram/types";
import {
  DIAGRAM_KIND_OPTIONS,
  type DiagramKindOption,
} from "~/features/diagram/kinds";
import { NO_STORED_MAP, revealLinkedView } from "~/features/diagram/view-link";
import { useViewLink } from "~/hooks/use-view-link";
import { GenerationAuditPanel } from "~/components/generation-audit-panel";
import { loadDiagramRenderer } from "./load-diagram-renderer";
import { GenerationActivity } from "./generation-activity";
import { DiagramMetadata } from "./diagram-metadata";
import { GenerationFeedback } from "./generation-feedback";
import { RepositorySource } from "./repository-source";
import { RepositoryToolbar } from "./repository-toolbar";
import { RepositoryStory } from "./repository-story";
import { RepositoryDiagramKind } from "./repository-diagram-kind";
import { useDiagramPresentation } from "./use-diagram-presentation";
import styles from "./workspace.module.css";

const MermaidChart = dynamic(loadDiagramRenderer, { loading: () => null });

export function RepositoryWorkspace({
  repository,
  state,
  loading,
  lastGenerated,
  onRegenerate,
  onCancel,
  onRenderError,
  regenerateDisabled = false,
  recovery,
  video,
  info,
  readme,
  kinds = DIAGRAM_KIND_OPTIONS,
}: {
  repository: string;
  state: DiagramStreamState;
  loading: boolean;
  lastGenerated?: Date;
  onRegenerate: () => void;
  onCancel: () => void;
  onRenderError: (message: string) => void;
  regenerateDisabled?: boolean;
  recovery?: ReactNode;
  /** Optional explainer video panel; the diagram stays the default view. */
  video?: ReactNode;
  /** More lines for the Info panel, mounted only while it is open. */
  info?: ReactNode;
  /** A stored public diagram, which the Export menu offers for READMEs. */
  readme?: { owner: string; repo: string };
  /** Diagram types besides the map; the map stays the default. */
  kinds?: readonly DiagramKindOption[];
}) {
  const {
    presented,
    result,
    layers,
    ready,
    active,
    failed,
    toolbarVisible,
    hasGeneration,
    workVisible,
    opening,
    announcement,
    renderFailed,
    candidateKey,
    complete,
    fail,
  } = useDiagramPresentation(state, loading, lastGenerated, onRenderError);
  const [zooming, setZooming] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [showVideo, setShowVideo] = useState(false);
  const [selectedKind, setKind] = useState<DiagramKindOption | null>(null);
  const [kindDiagram, setKindDiagram] = useState<string | null>(null);
  const [linkedView, clearLinkedView] = useViewLink();
  useEffect(() => {
    if (!linkedView) return;
    setKindDiagram(null);
    setKind(kinds.find((option) => option.id === linkedView) ?? null);
  }, [linkedView, kinds]);
  // Other types show only beside a drawn map; a run always shows the map.
  const kindsVisible =
    kinds.length > 0 && Boolean(presented) && ready && !active;
  const kind = kindsVisible ? selectedKind : null;
  const kindButtons = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // The tour and the other types appear later, and scroll to themselves.
    if (linkedView === "map" && kindsVisible)
      revealLinkedView(kindButtons.current?.nextElementSibling);
  }, [linkedView, kindsVisible]);
  const videoId = useId();
  const videoVisible = Boolean(video) && toolbarVisible && showVideo;
  const workspace = useRef<HTMLElement>(null);
  const work = useRef<HTMLDivElement>(null);
  const regenerate = useRef<HTMLButtonElement>(null);
  const stop = useRef<HTMLButtonElement>(null);
  const focusRun = useRef(false);
  const focusResult = useRef(false);
  const historyId = useId();
  const historyVisible = toolbarVisible && showHistory;
  const getSvg = useCallback(
    () =>
      workspace.current?.querySelector<SVGSVGElement>(
        '[data-diagram-visible="true"] .mermaid svg',
      ) ?? null,
    [],
  );
  useEffect(() => {
    if (active && focusRun.current) {
      stop.current?.focus({ preventScroll: true });
      focusRun.current = false;
    }
    if (
      toolbarVisible &&
      (focusResult.current || work.current?.contains(document.activeElement))
    ) {
      regenerate.current?.focus({ preventScroll: true });
      focusResult.current = false;
    }
  }, [active, toolbarVisible]);
  const regenerateDiagram = () => {
    focusRun.current = document.activeElement === regenerate.current;
    setShowHistory(false);
    setKind(null);
    clearLinkedView();
    onRegenerate();
  };
  const cancelGeneration = () => {
    focusResult.current = Boolean(
      presented && document.activeElement === stop.current,
    );
    onCancel();
  };
  return (
    <section
      ref={workspace}
      className={styles.workspace}
      aria-label="Repository diagram"
      data-repository-workspace
      data-ready={ready}
      data-has-diagram={Boolean(presented)}
      // The server-rendered readout under the workspace follows these
      // (readout.module.css): it waits for the stored diagram to be drawn and
      // steps aside once a new run starts on the page.
      data-opening={opening}
      data-live-run={state.startedAt !== undefined}
    >
      <div
        className={`${styles.fold} ${styles.toolbarFold}`}
        data-open={toolbarVisible}
        aria-hidden={!toolbarVisible}
        inert={!toolbarVisible}
      >
        <div className={styles.foldClip}>
          <RepositoryToolbar
            repository={repository}
            diagram={kind ? (kindDiagram ?? "") : result.diagram}
            historyId={historyId}
            historyVisible={historyVisible}
            toggleHistory={() => setShowHistory((value) => !value)}
            zooming={zooming}
            toggleZoom={() => setZooming((value) => !value)}
            onRegenerate={regenerateDiagram}
            regenerateDisabled={regenerateDisabled}
            regenerateRef={regenerate}
            getSvg={getSvg}
            pending={!presented}
            exportDisabled={Boolean(kind) && !kindDiagram}
            readme={kind ? undefined : readme}
            video={
              video
                ? {
                    id: videoId,
                    open: videoVisible,
                    toggle: () => setShowVideo((value) => !value),
                  }
                : undefined
            }
          />
        </div>
      </div>
      {video && (
        <div
          id={videoId}
          role="region"
          aria-label="Explainer video"
          className={styles.fold}
          data-open={videoVisible}
          aria-hidden={!videoVisible}
          inert={!videoVisible}
        >
          {/* Mounted only while open, so closing it stops playback and frees
              audio. A video being made keeps going (features/explainer/runs.ts). */}
          <div className={styles.foldClip}>{videoVisible && video}</div>
        </div>
      )}
      <div
        ref={work}
        className={styles.fold}
        data-open={workVisible}
        aria-hidden={!workVisible}
        inert={!workVisible}
      >
        <div className={styles.foldClip}>
          {hasGeneration && (
            <div className={styles.work}>
              {(!toolbarVisible || ready) && (
                <RepositorySource
                  repository={repository}
                  active={active}
                  stopRef={stop}
                  onCancel={cancelGeneration}
                  onRetry={regenerateDiagram}
                  retryLabel={
                    state.errorCode === NO_STORED_MAP
                      ? "Make the diagram"
                      : undefined
                  }
                />
              )}
              <GenerationFeedback
                key={state.startedAt ?? "stored"}
                state={state}
                active={active}
                renderFailed={renderFailed}
                hasPrevious={Boolean(presented && !ready)}
                recovery={recovery}
              />
            </div>
          )}
        </div>
      </div>
      <div
        id={historyId}
        role="region"
        aria-label="Info"
        className={styles.fold}
        data-open={historyVisible}
        aria-hidden={!historyVisible}
        inert={!historyVisible}
      >
        <div className={styles.foldClip}>
          <div className={styles.resultActivity}>
            {presented && (
              <>
                <GenerationActivity
                  state={presented.state}
                  repository={repository}
                />
                <DiagramMetadata
                  lastGenerated={presented.lastGenerated}
                  cost={presented.state.costSummary}
                />
              </>
            )}
            {historyVisible && info}
          </div>
        </div>
      </div>
      <span className="sr-only" role="status">
        {announcement}
      </span>
      {kindsVisible && (
        <div
          ref={kindButtons}
          className={styles.kinds}
          role="group"
          aria-label="Diagram type"
        >
          {[null, ...kinds].map((option) => (
            <button
              key={option?.id ?? "map"}
              type="button"
              className={styles.actionButton}
              aria-pressed={kind?.id === option?.id}
              onClick={() => {
                if (option?.id === kind?.id) return;
                clearLinkedView();
                setKindDiagram(null);
                setKind(option);
              }}
            >
              {option?.label ?? "Architecture map"}
            </button>
          ))}
        </div>
      )}
      {kind ? (
        <RepositoryDiagramKind
          key={kind.id}
          repository={repository}
          kind={kind}
          zooming={zooming}
          linked={linkedView === kind.id}
          onDiagram={setKindDiagram}
        />
      ) : (
        <RepositoryStory
          repository={repository}
          getSvg={getSvg}
          enabled={Boolean(presented) && ready && !active}
          startTour={linkedView === "tour"}
        />
      )}
      <div
        hidden={Boolean(kind)}
        className={styles.diagram}
        data-zooming={zooming}
        data-opening={opening}
        aria-busy={(active || opening) && !presented}
      >
        {layers.map((layer) => {
          const visible = presented?.key === layer.key;
          const candidate = candidateKey === layer.key;
          return (
            <div
              key={layer.key}
              className={styles.graphLayer}
              data-diagram-visible={visible && !kind}
              aria-hidden={!visible}
              inert={!visible}
            >
              <MermaidChart
                chart={layer.diagram}
                zoomingEnabled={zooming && !kind}
                containerClassName={styles.chart}
                onRenderComplete={candidate ? complete : undefined}
                onRenderError={candidate ? fail : undefined}
              />
            </div>
          );
        })}
      </div>
      {failed && state.latestSessionAudit && (
        <details className={styles.diagnostics}>
          <summary>Technical details</summary>
          <GenerationAuditPanel audit={state.latestSessionAudit} />
        </details>
      )}
    </section>
  );
}
