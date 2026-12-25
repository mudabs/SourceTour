"use client";

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import dynamic from "next/dynamic";
import * as Dialog from "@radix-ui/react-dialog";
import type { DiagramStreamState } from "~/features/diagram/types";
import {
  DIAGRAM_KIND_OPTIONS,
  type DiagramKindOption,
  type DiagramKindRecord,
} from "~/features/diagram/kinds";
import {
  kindItems,
  mapItemId,
  mapItems,
  mapNodeId,
  NO_ITEMS,
  type DiagramItems,
} from "~/features/diagram/items";
import type { KeptViews } from "~/components/mermaid-diagram-helpers";
import { NO_STORED_MAP } from "~/features/diagram/view-link";
import { useViewLink } from "~/hooks/use-view-link";
import type { DiagramSelection } from "~/components/mermaid-diagram";
import { GenerationAuditPanel } from "~/components/generation-audit-panel";
import { DiagramDrawerTrigger, DiagramSidebar } from "./diagram-sidebar";
import { loadDiagramRenderer } from "./load-diagram-renderer";
import { GenerationActivity } from "./generation-activity";
import { DiagramIndex } from "./diagram-index";
import { DiagramInspector } from "./diagram-inspector";
import { DiagramTour, DiagramTourButton } from "./diagram-tour";
import { DiagramMetadata } from "./diagram-metadata";
import { GenerationFeedback } from "./generation-feedback";
import { RepositorySource } from "./repository-source";
import { RepositoryToolbar } from "./repository-toolbar";
import { RepositoryStory, type DiagramStory } from "./repository-story";
import { RepositoryDiagramKind } from "./repository-diagram-kind";
import { useDiagramPresentation } from "./use-diagram-presentation";
import { WorkspacePanel } from "./workspace-panel";
import theme from "./workspace.module.css";
import styles from "./shell.module.css";

const MermaidChart = dynamic(loadDiagramRenderer, { loading: () => null });

const plural = (count: number, noun: string) =>
  `${count} ${noun}${count === 1 ? "" : "s"}`;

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
  // One panel at a time; the diagram stays on the stage behind it. "part" is the selected part's.
  const [panel, setPanel] = useState<
    "detail" | "info" | "video" | "part" | "tour" | null
  >(null);
  const [selectedKind, setKind] = useState<DiagramKindOption | null>(null);
  const [record, setRecord] = useState<DiagramKindRecord | null>(null);
  const [recordDrawn, setRecordDrawn] = useState(false);
  const [story, setStory] = useState<DiagramStory | null>(null);
  const [step, setStep] = useState(0);
  // Coming back to a type finds its drawing where the reader left it.
  const [views] = useState<KeptViews>(() => new Map());
  const [linkedView, clearLinkedView] = useViewLink();
  useEffect(() => {
    if (!linkedView) return;
    setRecord(null);
    setKind(kinds.find((option) => option.id === linkedView) ?? null);
    setPanel(linkedView === "tour" ? "detail" : null);
  }, [linkedView, kinds]);
  // Every new run returns to the map, also one a dialog on the page started.
  useEffect(() => {
    if (state.startedAt === undefined) return;
    setPanel((open) => (open === "detail" || open === "tour" ? null : open));
    setKind(null);
    clearLinkedView();
  }, [state.startedAt, clearLinkedView]);
  // Other types show only beside a drawn map; a run always shows the map.
  const kindsReady = Boolean(presented) && ready && !active;
  const kind = kindsReady ? selectedKind : null;
  const navVisible = kinds.length > 0 && (Boolean(presented) || opening);
  const detailId = useId();
  const infoId = useId();
  const videoId = useId();
  const toggle = (name: "detail" | "info" | "video", id: string) => ({
    id,
    open: toolbarVisible && panel === name,
    toggle: () => setPanel(panel === name ? null : name),
  });
  const infoPanel = toggle("info", infoId);
  const videoPanel = toggle("video", videoId);
  const closePanel = () => setPanel(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const closeDrawer = useCallback(() => setDrawerOpen(false), []);
  const workspace = useRef<HTMLElement>(null);
  const work = useRef<HTMLDivElement>(null);
  const regenerate = useRef<HTMLButtonElement>(null);
  const stop = useRef<HTMLButtonElement>(null);
  const focusRun = useRef(false);
  const focusResult = useRef(false);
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
    setPanel(null);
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
  const graph = presented?.state.graph;
  const showRecord = useCallback(
    (shown: DiagramKindRecord | null, drawn: boolean) => {
      setRecord(shown);
      setRecordDrawn(drawn);
    },
    [],
  );
  const items = useMemo(() => {
    if (!kindsReady) return NO_ITEMS;
    if (kind) return record ? kindItems(kind, record) : NO_ITEMS;
    return mapItems(graph, result.diagram, repository);
  }, [graph, kind, kindsReady, record, repository, result.diagram]);
  const selectable = useMemo(
    () =>
      new Map(
        [...items].map(([id, { label }]) => [id, `Show details for ${label}`]),
      ),
    [items],
  );
  // Another diagram reuses ids, so a choice counts only among the parts it was made from.
  const [picked, setPicked] = useState<
    (DiagramSelection & { items: DiagramItems }) | null
  >(null);
  const selection =
    panel === "part" && picked?.items === items && items.has(picked.id)
      ? picked
      : null;
  const indexButton = useRef<HTMLButtonElement>(null);
  const fromIndex = useRef(false);
  const select = (id: string, from: "drawing" | "messages" | "index") => {
    fromIndex.current = from === "index";
    setPicked({ items, id, reveal: from !== "drawing" });
    setPanel("part");
  };
  const selectDrawn = (id: string) => select(id, "drawing");
  const selectedId = selection?.id;
  /** Back to what was used to select it. */
  const closePart = useCallback(() => {
    setPanel(null);
    const part = workspace.current?.querySelector<HTMLElement>(
      `[data-selectable-id="${selectedId}"]`,
    );
    ((fromIndex.current ? null : part) ?? indexButton.current)?.focus({
      preventScroll: true,
    });
  }, [selectedId]);
  const node = selectedId && !kind ? mapNodeId(selectedId) : null;
  const explained =
    node && story && Object.hasOwn(story.parts, node)
      ? story.parts[node]
      : undefined;
  // Only the map has a tour, and only once its story is there.
  const steps = kindsReady && !kind ? (story?.steps ?? []) : [];
  const touring = panel === "tour" && steps.length > 0;
  const nodeIds = touring ? steps[step]?.nodeIds : undefined;
  const tourStop = useMemo(
    () => nodeIds && { ids: nodeIds.map(mapItemId) },
    [nodeIds],
  );
  const tourButton = useRef<HTMLButtonElement>(null);
  const startTour = useCallback(() => {
    setStep(0);
    setPanel("tour");
  }, []);
  const endTour = useCallback(() => {
    setPanel(null);
    tourButton.current?.focus({ preventScroll: true });
  }, []);
  // A link to the tour opens the story, and the tour once there is one.
  useEffect(() => {
    if (linkedView === "tour" && story?.steps.length) startTour();
  }, [linkedView, startTour, story]);
  return (
    <Dialog.Root
      open={drawerOpen && navVisible}
      onOpenChange={(open) => {
        // Where the header ends now; the page cannot scroll while it is open.
        workspace.current?.style.setProperty("--scrolled", `${scrollY}px`);
        setDrawerOpen(open);
      }}
    >
      <section
        ref={workspace}
        className={`${theme.controlsTheme} ${styles.shell}`}
        aria-label="Repository diagram"
        data-repository-workspace
        data-nav={navVisible}
        // The server-rendered readout under the workspace follows these
        // (readout.module.css): it waits for the stored diagram to be drawn and
        // steps aside once a new run starts on the page.
        data-opening={opening}
        data-live-run={state.startedAt !== undefined}
      >
        {navVisible && (
          <DiagramSidebar
            kinds={kinds}
            selected={kind}
            disabled={!kindsReady}
            drawerOpen={drawerOpen}
            onDrawerClose={closeDrawer}
            onSelect={(option) => {
              clearLinkedView();
              setRecord(null);
              setPanel(null);
              setKind(option);
            }}
          />
        )}
        <div className={styles.board}>
          <div className={styles.heading}>
            {navVisible && <DiagramDrawerTrigger />}
            <div className={styles.title}>
              <h1>
                <span className="sr-only">{repository}</span>{" "}
                {kind?.label ?? "Architecture map"}
              </h1>
              {!kind && graph && (
                <p className={styles.counts}>
                  {plural(graph.nodes.length, "component")} ·{" "}
                  {plural(graph.edges.length, "connection")}
                </p>
              )}
            </div>
            {toolbarVisible && (
              <RepositoryToolbar
                repository={repository}
                view={kind?.id}
                diagram={kind ? (record?.mermaid ?? "") : result.diagram}
                detail={{
                  ...toggle("detail", detailId),
                  label: kind ? "Details" : "Story",
                  disabled: kind ? !record : !kindsReady,
                }}
                info={infoPanel}
                video={video ? videoPanel : undefined}
                onRegenerate={regenerateDiagram}
                regenerateDisabled={regenerateDisabled}
                regenerateRef={regenerate}
                getSvg={getSvg}
                pending={!presented}
                exportDisabled={Boolean(kind) && !(record && recordDrawn)}
                readme={kind ? undefined : readme}
              />
            )}
          </div>
          <span className="sr-only" role="status">
            {kind ? "" : announcement}
          </span>
          <div
            hidden={Boolean(kind)}
            className={styles.stage}
            data-empty={!presented && workVisible}
            aria-busy={(active || opening) && !presented}
          >
            {layers.map((layer) => {
              const visible = presented?.key === layer.key;
              const candidate = candidateKey === layer.key;
              return (
                <div
                  key={layer.key}
                  className={styles.layer}
                  data-diagram-visible={visible && !kind}
                  aria-hidden={!visible}
                  inert={!visible}
                >
                  <MermaidChart
                    chart={layer.diagram}
                    views={views}
                    selectable={visible && !kind ? selectable : undefined}
                    selection={visible && !kind ? selection : null}
                    stop={visible ? tourStop : null}
                    onSelect={selectDrawn}
                    onRenderComplete={candidate ? complete : undefined}
                    onRenderError={candidate ? fail : undefined}
                  />
                </div>
              );
            })}
          </div>
          {kind ? (
            <RepositoryDiagramKind
              key={kind.id}
              repository={repository}
              kind={kind}
              detailId={detailId}
              detailOpen={panel === "detail"}
              onDetailClose={closePanel}
              onRecord={showRecord}
              items={items}
              selectable={selectable}
              selection={selection}
              onSelect={select}
              views={views}
            />
          ) : (
            <WorkspacePanel
              id={detailId}
              open={kindsReady && panel === "detail"}
              onClose={closePanel}
            >
              <RepositoryStory
                // The story of the previous map does not explain a new one.
                key={presented?.key}
                repository={repository}
                enabled={kindsReady}
                onStory={setStory}
                onTour={startTour}
              />
            </WorkspacePanel>
          )}
          {selection && (
            <DiagramInspector
              item={items.get(selection.id)!}
              selection={selection}
              explained={explained}
              onClose={closePart}
            />
          )}
          {items.size > 0 && (
            <DiagramIndex
              title={kind ? (kind.partsLabel ?? kind.label) : "Component index"}
              items={items}
              selectedId={selection?.id ?? null}
              buttonRef={indexButton}
              onPick={(id) => select(id, "index")}
            />
          )}
          {steps.length > 0 && (
            <DiagramTourButton
              touring={touring}
              buttonRef={tourButton}
              onClick={touring ? endTour : startTour}
            />
          )}
          {touring && (
            <DiagramTour
              steps={steps}
              step={step}
              onStep={setStep}
              onEnd={endTour}
            />
          )}
          {video && (
            <WorkspacePanel
              id={videoId}
              label="Explainer video"
              large
              open={videoPanel.open}
              onClose={closePanel}
            >
              {/* Mounted only while open, so closing it stops playback and frees
                audio. A video being made keeps going (features/explainer/runs.ts). */}
              {videoPanel.open && video}
            </WorkspacePanel>
          )}
          <WorkspacePanel
            id={infoId}
            label="Info"
            open={infoPanel.open}
            onClose={closePanel}
          >
            {presented && (
              <div className={theme.resultActivity}>
                <GenerationActivity
                  state={presented.state}
                  repository={repository}
                />
                <DiagramMetadata
                  lastGenerated={presented.lastGenerated}
                  cost={presented.state.costSummary}
                />
              </div>
            )}
            {infoPanel.open && info}
          </WorkspacePanel>
          <div
            ref={work}
            className={`neo-panel ${styles.work}`}
            data-alone={!presented}
            hidden={!workVisible}
          >
            {hasGeneration && (
              <>
                {/* Kept, hidden, when a run ends: Stop still has the focus that
                  Regenerate takes over. */}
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
                {failed && state.latestSessionAudit && (
                  <details className={theme.diagnostics}>
                    <summary>Technical details</summary>
                    <GenerationAuditPanel audit={state.latestSessionAudit} />
                  </details>
                )}
              </>
            )}
          </div>
        </div>
      </section>
    </Dialog.Root>
  );
}
