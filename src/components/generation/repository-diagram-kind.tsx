"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import dynamic from "next/dynamic";
import { Ban, CircleAlert, ExternalLink, Pause, Square } from "lucide-react";
import type {
  DiagramKindOption,
  DiagramKindRecord,
  DiagramKindResponse,
} from "~/features/diagram/kinds";
import type { KeptViews } from "~/components/mermaid-diagram-helpers";
import { ActivityMark } from "./activity-mark";
import { ElapsedTime, useGenerationClock } from "./generation-status";
import { loadDiagramRenderer } from "./load-diagram-renderer";
import { WorkspacePanel } from "./workspace-panel";
import styles from "./story.module.css";
import shell from "./shell.module.css";
import work from "./workspace.module.css";

const MermaidChart = dynamic(loadDiagramRenderer, { loading: () => null });

const UNAVAILABLE = "This diagram is unavailable right now.";

/** A record on the stage; `run` tells a remake with the same text apart. */
interface Drawing {
  run: number;
  stale: boolean;
  record: DiagramKindRecord;
}

/** What a reader starts: the diagram, or the story first and then the diagram. */
type Make = "generate" | "story";

type Step =
  | { phase: "loading" | "missing" | "ready" }
  | { phase: "making"; task: Make | "draw" }
  | { phase: "stopped"; task: Make }
  | { phase: "error"; task: Make | "read"; message: string }
  | { phase: "unavailable"; reason: string; story?: "missing" | "stale" };

/** The answer, why there is none, or null once nobody waits for it any more. */
async function ask<T extends { status: string }>(
  path: string,
  body: object,
  signal: AbortSignal,
  fallback: string,
): Promise<T | { error: string } | null> {
  try {
    const response = await fetch(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
    const data = (await response.json().catch(() => ({}))) as
      T | { error?: string };
    if (signal.aborted) return null;
    if (response.ok && "status" in data) return data;
    return { error: ("error" in data && data.error) || fallback };
  } catch {
    return signal.aborted ? null : { error: fallback };
  }
}

const MAKING = {
  generate: "Reading the code",
  story: "Writing the story",
  draw: "Drawing the diagram",
};

function Making({
  title,
  stopLabel,
  stopRef,
  onStop,
}: {
  title: string;
  stopLabel: string;
  stopRef: RefObject<HTMLButtonElement | null>;
  onStop: () => void;
}) {
  const { seconds } = useGenerationClock({ running: true, paused: false });
  return (
    <div className={work.statusLine}>
      <ActivityMark />
      <span className={work.statusTitle}>{title}</span>
      <ElapsedTime seconds={seconds} />
      <button
        ref={stopRef}
        type="button"
        className={work.stop}
        aria-label={stopLabel}
        onClick={onStop}
      >
        <Square size={12} fill="currentColor" aria-hidden="true" />
      </button>
    </div>
  );
}

/** What an answer without a drawing leaves on the stage. */
function toStep(
  answer: Exclude<DiagramKindResponse, { status: "ready" }>,
): Step {
  return answer.status === "unavailable"
    ? { phase: "unavailable", reason: answer.reason, story: answer.story }
    : { phase: "missing" };
}

/** One diagram type other than the map: read on open, made on request, kept with the map it was built from. */
export function RepositoryDiagramKind({
  repository,
  kind,
  detailId,
  detailOpen,
  onDetailOpen,
  onDetailClose,
  onDiagram,
  views,
}: {
  repository: string;
  kind: DiagramKindOption;
  /** The panel with what the type shows and the parts it lists. */
  detailId: string;
  detailOpen: boolean;
  onDetailOpen: () => void;
  onDetailClose: () => void;
  /** The Mermaid source being shown, for Export; null while there is none. */
  onDiagram: (mermaid: string | null) => void;
  views: KeptViews;
}) {
  const [step, setStep] = useState<Step>({ phase: "loading" });
  // The drawing stays, with its details and export, until its replacement is drawn.
  const [drawing, setDrawing] = useState<Drawing | null>(null);
  const [replacement, setReplacement] = useState<Drawing | null>(null);
  const [owner, repo] = repository.split("/");
  const { id, label } = kind;

  // One request at a time: a newer one, Stop, another type, another repository
  // or a new map ends it, and its late answer changes nothing.
  const current = useRef<AbortController>(undefined);
  const begin = useCallback(() => {
    current.current?.abort();
    current.current = new AbortController();
    return current.current.signal;
  }, []);

  const request = useCallback(
    (action: "read" | "generate", signal: AbortSignal) =>
      ask<DiagramKindResponse>(
        "/api/diagram-kind",
        { username: owner, repo, kind: id, action },
        signal,
        UNAVAILABLE,
      ),
    [owner, repo, id],
  );

  const read = useCallback(async () => {
    const signal = begin();
    setDrawing(null);
    setReplacement(null);
    setStep({ phase: "loading" });
    const answer = await request("read", signal);
    if (!answer) return;
    if ("error" in answer)
      setStep({ phase: "error", task: "read", message: answer.error });
    else if (answer.status === "ready") {
      setDrawing({ run: 0, stale: answer.stale, record: answer.record });
      setStep({ phase: "ready" });
    } else setStep(toStep(answer));
  }, [begin, request]);

  useEffect(() => {
    void read();
    return () => current.current?.abort();
  }, [read]);

  const make = async (task: Make) => {
    const signal = begin();
    if (task === "story") {
      setStep({ phase: "making", task });
      const story = await ask(
        "/api/story",
        { username: owner, repo, action: "generate" },
        signal,
        "The story is unavailable right now.",
      );
      // Stopped: the diagram is not started either.
      if (!story) return;
      if ("error" in story)
        return setStep({ phase: "error", task, message: story.error });
    }
    setStep({ phase: "making", task: "generate" });
    const answer = await request("generate", signal);
    if (!answer) return;
    if ("error" in answer)
      return setStep({
        phase: "error",
        task: "generate",
        message: answer.error,
      });
    if (answer.status !== "ready") return setStep(toStep(answer));
    const made = {
      run: (drawing?.run ?? 0) + 1,
      stale: answer.stale,
      record: answer.record,
    };
    if (drawing) {
      setReplacement(made);
      setStep({ phase: "making", task: "draw" });
    } else {
      setDrawing(made);
      setStep({ phase: "ready" });
    }
  };
  const stop = () => {
    current.current?.abort();
    setReplacement(null);
    setStep({
      phase: "stopped",
      task:
        step.phase === "making" && step.task === "story" ? "story" : "generate",
    });
  };
  const replaced = () => {
    setDrawing(replacement);
    setReplacement(null);
    setStep({ phase: "ready" });
  };
  const notReplaced = () => {
    setReplacement(null);
    setStep({
      phase: "error",
      task: "generate",
      message: "The new diagram could not be drawn.",
    });
  };

  // The button that starts a run gives way to Stop, and Stop to the next button
  // or the new drawing: the focus follows instead of going to the top of the page.
  const making = step.phase === "making";
  const stage = useRef<HTMLDivElement>(null);
  const action = useRef<HTMLButtonElement>(null);
  const stopButton = useRef<HTMLButtonElement>(null);
  const wasMaking = useRef(false);
  useEffect(() => {
    if (
      making !== wasMaking.current &&
      document.activeElement === document.body
    )
      (making ? stopButton.current : (action.current ?? stage.current))?.focus({
        preventScroll: true,
      });
    wasMaking.current = making;
  }, [making]);

  const shown = drawing?.record.mermaid ?? null;
  useEffect(() => {
    onDiagram(shown);
    return () => onDiagram(null);
  }, [shown, onDiagram]);

  const parts = drawing?.record.parts;
  const [selected, setSelected] = useState<string | null>(null);
  const selectable = useMemo(
    () =>
      new Map(
        Object.entries(parts ?? {}).map(([id, part]) => [
          id,
          `Show details for ${part.title}`,
        ]),
      ),
    [parts],
  );
  useEffect(() => setSelected(null), [parts]);
  const selectFromDiagram = (id: string) => {
    setSelected(id);
    onDetailOpen();
  };
  useEffect(() => {
    if (selected && detailOpen)
      document
        .getElementById(`part-${selected}`)
        ?.scrollIntoView({ block: "nearest" });
  }, [selected, detailOpen]);

  const makeButton = (text: string, task: Make | "read") => (
    <button
      ref={action}
      type="button"
      className={styles.primary}
      onClick={() => void (task === "read" ? read() : make(task))}
    >
      {text}
    </button>
  );
  const makeText = {
    generate: drawing ? "Make it again" : `Make the ${label}`,
    story: `Make the story, then the ${label}`,
  };
  const failure = {
    read: `Couldn’t open the ${label}`,
    generate: `Couldn’t make the ${label}`,
    story: "Couldn’t write the story",
  };

  /** What is known or happening now, and what the reader can do about it. */
  const now = () => {
    switch (step.phase) {
      case "loading":
        return (
          <div className={work.statusLine}>
            <ActivityMark />
            <p className={work.statusTitle}>Loading {label}…</p>
          </div>
        );
      case "missing":
        return (
          <>
            <p className={styles.muted}>Not made for this repository yet.</p>
            {makeButton(makeText.generate, "generate")}
          </>
        );
      case "making":
        return (
          <Making
            title={MAKING[step.task]}
            stopLabel={`Stop making the ${label}`}
            stopRef={stopButton}
            onStop={stop}
          />
        );
      case "stopped":
        return (
          <>
            <div className={work.statusLine}>
              <Pause size={17} aria-hidden="true" />
              <p className={work.statusTitle}>Stopped</p>
            </div>
            {makeButton(makeText[step.task], step.task)}
          </>
        );
      case "error":
        return (
          <>
            <div role="alert">
              <div className={work.statusLine}>
                <CircleAlert size={17} aria-hidden="true" />
                <p className={work.statusTitle}>{failure[step.task]}</p>
              </div>
              <p className={styles.error}>{step.message}</p>
            </div>
            {makeButton("Try again", step.task)}
          </>
        );
      case "unavailable":
        return step.story ? (
          <>
            <p className={styles.muted}>{step.reason}</p>
            {makeButton(
              step.story === "stale"
                ? `Remake the story, then the ${label}`
                : makeText.story,
              "story",
            )}
          </>
        ) : (
          <div>
            <div className={`${work.statusLine} ${shell.unavailable}`}>
              <Ban size={17} aria-hidden="true" />
              <p className={work.statusTitle}>
                Not available for this repository
              </p>
            </div>
            <p className={styles.muted}>{step.reason}</p>
          </div>
        );
      case "ready":
        return drawing?.stale && makeButton(makeText.generate, "generate");
    }
  };
  // An error is announced by its alert.
  const announcement = {
    loading: `Loading ${label}`,
    missing: `${label}: not made for this repository yet`,
    making: step.phase === "making" ? MAKING[step.task] : "",
    stopped: "Stopped",
    error: "",
    unavailable:
      step.phase === "unavailable" && !step.story
        ? `${label}: not available for this repository`
        : `${label}: needs the story first`,
    ready: `${label} ready`,
  }[step.phase];
  const status = (
    <span className="sr-only" role="status">
      {announcement}
    </span>
  );

  if (!drawing) {
    return (
      <>
        {status}
        <div
          ref={stage}
          role="group"
          aria-label={label}
          tabIndex={-1}
          className={shell.note}
        >
          {step.phase === "loading" ? (
            <div className={shell.state}>{now()}</div>
          ) : (
            <section
              className={`${styles.card} ${shell.state}`}
              aria-label={label}
            >
              <div className={styles.cardHeader}>
                <h2>{label}</h2>
              </div>
              <p className={styles.muted}>{kind.description}</p>
              {now()}
            </section>
          )}
        </div>
      </>
    );
  }

  const { record, stale } = drawing;
  return (
    <>
      {status}
      {(stale || step.phase !== "ready") && (
        <div className={shell.notice}>
          {stale && (
            <p className={styles.muted}>
              Made from an older architecture map. It may not match the map
              shown now.
            </p>
          )}
          <div className={shell.now}>{now()}</div>
        </div>
      )}
      <div
        ref={stage}
        role="group"
        aria-label={label}
        tabIndex={-1}
        className={shell.stage}
      >
        {[drawing, ...(replacement ? [replacement] : [])].map((layer) => {
          const visible = layer === drawing;
          return (
            <div
              key={layer.run}
              className={shell.layer}
              data-diagram-visible={visible}
              aria-hidden={!visible}
              inert={!visible}
            >
              <MermaidChart
                chart={layer.record.mermaid}
                views={views}
                selectable={visible ? selectable : undefined}
                selectedId={visible ? selected : null}
                onSelect={selectFromDiagram}
                onRenderComplete={visible ? undefined : replaced}
                onRenderError={visible ? undefined : notReplaced}
              />
            </div>
          );
        })}
      </div>
      <WorkspacePanel id={detailId} open={detailOpen} onClose={onDetailClose}>
        <section className={styles.card} aria-label={label}>
          <div className={styles.cardHeader}>
            <h2>{label}</h2>
            <span className={styles.ref} title={record.ref}>
              at{" "}
              {record.ref.length === 40 ? record.ref.slice(0, 7) : record.ref}
              {record.model ? ` · ${record.model}` : ""}
            </span>
          </div>
          <p className={styles.muted}>{kind.description}</p>
          {record.summary && <p className={styles.summary}>{record.summary}</p>}
        </section>
        {parts && Object.keys(parts).length > 0 && (
          <section
            className={styles.card}
            aria-label={kind.partsLabel ?? "Details"}
          >
            <div className={styles.cardHeader}>
              <h2>{kind.partsLabel ?? "Details"}</h2>
            </div>
            <p className={styles.muted}>
              Select one
              {kind.partsInDiagram === false ? "" : " in the diagram or"} below
              to see what was read and the files it comes from.
            </p>
            <ul className={styles.partList}>
              {Object.entries(parts).map(([id, part]) => (
                <li key={id} id={`part-${id}`}>
                  <button
                    type="button"
                    className={styles.partButton}
                    aria-expanded={selected === id}
                    aria-controls={`part-${id}-details`}
                    onClick={() => setSelected(selected === id ? null : id)}
                  >
                    {part.title}
                  </button>
                  {selected === id && (
                    <div id={`part-${id}-details`} className={styles.part}>
                      <ul className={styles.partLines}>
                        {part.lines.map((line, index) => (
                          <li key={index}>{line}</li>
                        ))}
                      </ul>
                      <ul className={styles.evidence} aria-label="Files">
                        {(record.evidence[id] ?? []).map((item) => (
                          <li key={item.path}>
                            <a
                              href={item.url}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              {item.path}
                              <ExternalLink aria-hidden size={12} />
                            </a>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}
      </WorkspacePanel>
    </>
  );
}
