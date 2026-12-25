"use client";

import { useCallback, useEffect, useState } from "react";
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
} from "lucide-react";

import styles from "./story.module.css";

interface StoryEvidence {
  path: string;
  url: string;
}

/** What the story says about parts of the map, by node id. */
export type StoryParts = Record<
  string,
  { text: string; grounded: boolean; evidence: StoryEvidence[] }
>;

interface DiagramStory {
  summary: string;
  ref: string;
  steps: {
    title: string;
    text: string;
    nodeIds: string[];
    evidence: StoryEvidence[];
  }[];
  parts: StoryParts;
}

type Phase = "idle" | "loading" | "missing" | "generating" | "ready" | "error";

const NODE_ID = /-flowchart-node_([a-z][a-z0-9_]*)-\d+$/;
const FOCUS = "rd-story-focus";
const DIMMED = "rd-story-dimmed";

function nodeElements(svg: SVGSVGElement, nodeId: string): Element[] {
  return [
    ...svg.querySelectorAll(`g.node[id*="-flowchart-node_${nodeId}-"]`),
  ].filter((element) => NODE_ID.exec(element.id)?.[1] === nodeId);
}

function Evidence({ items }: { items: StoryEvidence[] }) {
  if (items.length === 0) return null;
  return (
    <ul className={styles.evidence}>
      {items.map((item) => (
        <li key={item.path}>
          <a href={item.url} target="_blank" rel="noopener noreferrer">
            {item.path}
            <ExternalLink aria-hidden size={12} />
          </a>
        </li>
      ))}
    </ul>
  );
}

/**
 * The story of a stored diagram: a plain summary and a guided tour that highlights the parts it talks about. Its
 * explanation of each part shows with that part (diagram-inspector.tsx). Made on request and kept with the diagram.
 */
export function RepositoryStory({
  repository,
  getSvg,
  enabled,
  open,
  onParts,
  startTour = false,
}: {
  repository: string;
  getSvg: () => SVGSVGElement | null;
  enabled: boolean;
  /** Whether the panel this sits in is showing. */
  open: boolean;
  /** The explanations of the story shown here; null while there is none. */
  onParts: (parts: StoryParts | null) => void;
  /** Open the tour as soon as there is a story. */
  startTour?: boolean;
}) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [story, setStory] = useState<DiagramStory | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [step, setStep] = useState<number | null>(null);
  const [owner, repo] = repository.split("/");

  const request = useCallback(
    async (action: "read" | "generate") => {
      const response = await fetch("/api/story", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username: owner, repo, action }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        status?: string;
        story?: DiagramStory;
        error?: string;
      };
      if (!response.ok)
        throw new Error(data.error ?? "The story is unavailable right now.");
      return data;
    },
    [owner, repo],
  );

  useEffect(() => {
    if (!enabled || phase !== "idle") return;
    setPhase("loading");
    request("read")
      .then((data) => {
        if (data.status === "ready" && data.story) {
          setStory(data.story);
          setPhase("ready");
        } else {
          setPhase("missing");
        }
      })
      .catch(() => setPhase("missing"));
  }, [enabled, phase, request]);

  useEffect(() => {
    if (startTour && story) setStep(0);
  }, [startTour, story]);

  const generate = async () => {
    setPhase("generating");
    setError(null);
    try {
      const data = await request("generate");
      if (!data.story) throw new Error("The story is unavailable right now.");
      setStory(data.story);
      setPhase("ready");
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "The story is unavailable right now.",
      );
      setPhase("error");
    }
  };

  // Highlight the parts the current step talks about; dim the rest.
  useEffect(() => {
    const svg = getSvg();
    if (!svg || !open) return;
    svg
      .querySelectorAll(`.${FOCUS}`)
      .forEach((element) => element.classList.remove(FOCUS));
    svg.classList.remove(DIMMED);
    const ids = step !== null ? story?.steps[step]?.nodeIds : undefined;
    if (!ids?.length) return;
    svg.classList.add(DIMMED);
    for (const id of ids)
      nodeElements(svg, id).forEach((element) => element.classList.add(FOCUS));
    return () => {
      svg
        .querySelectorAll(`.${FOCUS}`)
        .forEach((element) => element.classList.remove(FOCUS));
      svg.classList.remove(DIMMED);
    };
  }, [getSvg, open, step, story]);

  const parts = story?.parts ?? null;
  useEffect(() => {
    onParts(parts);
    return () => onParts(null);
  }, [onParts, parts]);

  if (!enabled) return null;
  if (phase === "idle" || phase === "loading")
    return <p className={styles.muted}>Loading the story…</p>;

  if (!story) {
    return (
      <section className={styles.card} aria-label="Story">
        <div className={styles.cardHeader}>
          <BookOpen aria-hidden size={18} />
          <h2>The story behind this diagram</h2>
        </div>
        <p className={styles.muted}>
          A plain-language summary, a guided tour of how the parts work
          together, and an explanation for each part, with links to the code it
          comes from.
        </p>
        {error && <p className={styles.error}>{error}</p>}
        <button
          type="button"
          className={styles.primary}
          onClick={generate}
          disabled={phase === "generating"}
        >
          {phase === "generating" ? "Reading the code…" : "Tell me the story"}
        </button>
      </section>
    );
  }

  const current = step !== null ? story.steps[step] : null;
  return (
    <section className={styles.card} aria-label="Story">
      <div className={styles.cardHeader}>
        <BookOpen aria-hidden size={18} />
        <h2>The story</h2>
        <span className={styles.ref} title={story.ref}>
          at {story.ref.length === 40 ? story.ref.slice(0, 7) : story.ref}
        </span>
      </div>
      <p className={styles.summary}>{story.summary}</p>

      {current ? (
        <div className={styles.step} aria-live="polite">
          <p className={styles.stepCount}>
            Step {step! + 1} of {story.steps.length}
          </p>
          <h3>{current.title}</h3>
          <p>{current.text}</p>
          <Evidence items={current.evidence} />
          <div className={styles.controls}>
            <button
              type="button"
              onClick={() => setStep(step! > 0 ? step! - 1 : null)}
            >
              <ChevronLeft aria-hidden size={16} />{" "}
              {step === 0 ? "Summary" : "Back"}
            </button>
            {step! < story.steps.length - 1 ? (
              <button
                type="button"
                className={styles.primary}
                onClick={() => setStep(step! + 1)}
              >
                Next <ChevronRight aria-hidden size={16} />
              </button>
            ) : (
              <button
                type="button"
                className={styles.primary}
                onClick={() => setStep(null)}
              >
                Finish
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className={styles.controls}>
          <button
            type="button"
            className={styles.primary}
            onClick={() => setStep(0)}
          >
            Start the tour <ChevronRight aria-hidden size={16} />
          </button>
          <span className={styles.muted}>
            Or click any part of the diagram to see what it does.
          </span>
        </div>
      )}
    </section>
  );
}
