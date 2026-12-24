"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { ExternalLink } from "lucide-react";
import type {
  DiagramKindOption,
  DiagramKindRecord,
  DiagramKindResponse,
} from "~/features/diagram/kinds";
import { loadDiagramRenderer } from "./load-diagram-renderer";
import { revealLinkedView } from "~/features/diagram/view-link";
import styles from "./story.module.css";
import workspaceStyles from "./workspace.module.css";

const MermaidChart = dynamic(loadDiagramRenderer, { loading: () => null });

type View =
  | { phase: "loading" | "missing" | "generating" | "story" }
  | { phase: "error"; message: string }
  | { phase: "unavailable"; reason: string; story?: "missing" | "stale" }
  | { phase: "ready"; stale: boolean; record: DiagramKindRecord };

/** One diagram type other than the map: read on open, made on request, kept with the map it was built from. */
export function RepositoryDiagramKind({
  repository,
  kind,
  zooming,
  linked = false,
  onDiagram,
}: {
  repository: string;
  kind: DiagramKindOption;
  zooming: boolean;
  /** The address asked for this type, so it scrolls into view once. */
  linked?: boolean;
  /** The Mermaid source being shown, for Export; null while there is none. */
  onDiagram: (mermaid: string | null) => void;
}) {
  const [view, setView] = useState<View>({ phase: "loading" });
  const [owner, repo] = repository.split("/");
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const request = useCallback(
    async (action: "read" | "generate"): Promise<View> => {
      const response = await fetch("/api/diagram-kind", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username: owner, repo, kind: kind.id, action }),
      });
      const data = (await response.json().catch(() => ({}))) as
        DiagramKindResponse | { error?: string };
      if (!response.ok || !("status" in data)) {
        return {
          phase: "error",
          message:
            ("error" in data && data.error) ||
            "This diagram is unavailable right now.",
        };
      }
      return data.status === "ready"
        ? { phase: "ready", stale: data.stale, record: data.record }
        : data.status === "unavailable"
          ? { phase: "unavailable", reason: data.reason, story: data.story }
          : { phase: "missing" };
    },
    [owner, repo, kind.id],
  );

  useEffect(() => {
    let current = true;
    setView({ phase: "loading" });
    request("read")
      .catch(() => ({ phase: "missing" }) as View)
      .then((next) => current && setView(next));
    return () => {
      current = false;
    };
  }, [request]);

  const shown = view.phase === "ready" ? view.record.mermaid : null;
  useEffect(() => onDiagram(shown), [shown, onDiagram]);

  const parts = view.phase === "ready" ? view.record.parts : undefined;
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
  const selectFromDiagram = useCallback((id: string) => {
    setSelected(id);
    document.getElementById(`part-${id}`)?.scrollIntoView({ block: "nearest" });
  }, []);

  const main = useRef<HTMLDivElement>(null);
  const revealed = useRef(false);
  const reveal = useCallback(() => {
    if (!linked || revealed.current) return;
    revealed.current = true;
    revealLinkedView(main.current);
  }, [linked]);
  // A drawn diagram calls this itself, once the page is long enough to scroll.
  useEffect(() => {
    if (view.phase !== "loading" && view.phase !== "ready") reveal();
  }, [view.phase, reveal]);

  const generate = async () => {
    setView({ phase: "generating" });
    const next = await request("generate").catch(() => ({
      phase: "error" as const,
      message: "This diagram is unavailable right now.",
    }));
    // Switching to another type while it is made leaves nothing to update.
    if (mounted.current) setView(next);
  };

  // A type drawn from the story: make (or remake) the story, then the type.
  const storyThenGenerate = async () => {
    setView({ phase: "story" });
    const response = await fetch("/api/story", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: owner, repo, action: "generate" }),
    }).catch(() => null);
    if (!mounted.current) return;
    if (!response?.ok) {
      const data = (await response?.json().catch(() => ({}))) as
        { error?: string } | undefined;
      setView({
        phase: "error",
        message: data?.error ?? "The story is unavailable right now.",
      });
      return;
    }
    await generate();
  };

  const busy = view.phase === "generating" || view.phase === "story";
  const makeButton = (label: string, withStory = false) => (
    <button
      type="button"
      className={styles.primary}
      onClick={withStory ? storyThenGenerate : generate}
      disabled={busy}
    >
      {view.phase === "story"
        ? "Writing the story…"
        : view.phase === "generating"
          ? "Reading the code…"
          : label}
    </button>
  );

  if (view.phase === "loading") {
    return <p className={styles.muted}>Loading {kind.label}…</p>;
  }
  if (view.phase !== "ready") {
    return (
      <section ref={main} className={styles.card} aria-label={kind.label}>
        <div className={styles.cardHeader}>
          <h2>{kind.label}</h2>
        </div>
        <p className={styles.muted}>{kind.description}</p>
        {view.phase === "unavailable" && view.story ? (
          <>
            <p className={styles.muted}>{view.reason}</p>
            {makeButton(
              `${view.story === "stale" ? "Remake" : "Make"} the story, then the ${kind.label}`,
              true,
            )}
          </>
        ) : view.phase === "unavailable" ? (
          <p className={styles.muted}>
            Not available for this repository. {view.reason}
          </p>
        ) : (
          <>
            {view.phase === "error" && (
              <p className={styles.error}>{view.message}</p>
            )}
            {makeButton(`Make the ${kind.label}`)}
          </>
        )}
      </section>
    );
  }

  const { record, stale } = view;
  return (
    <>
      <section className={styles.card} aria-label={kind.label}>
        <div className={styles.cardHeader}>
          <h2>{kind.label}</h2>
          <span className={styles.ref} title={record.ref}>
            at {record.ref.length === 40 ? record.ref.slice(0, 7) : record.ref}
            {record.model ? ` · ${record.model}` : ""}
          </span>
        </div>
        <p className={styles.muted}>{kind.description}</p>
        {record.summary && <p className={styles.summary}>{record.summary}</p>}
        {stale && (
          <>
            <p className={styles.muted}>
              Made from an older architecture map. It may not match the map
              shown now.
            </p>
            {makeButton("Make it again")}
          </>
        )}
      </section>
      <div
        ref={main}
        className={workspaceStyles.diagram}
        data-zooming={zooming}
      >
        <div className={workspaceStyles.graphLayer} data-diagram-visible="true">
          <MermaidChart
            chart={record.mermaid}
            zoomingEnabled={zooming}
            containerClassName={workspaceStyles.chart}
            selectable={selectable}
            selectedId={selected}
            onSelect={selectFromDiagram}
            onRenderComplete={reveal}
          />
        </div>
      </div>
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
            {kind.partsInDiagram === false ? "" : " in the diagram or"} below to
            see what was read and the files it comes from.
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
    </>
  );
}
