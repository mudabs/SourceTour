"use client";

import { useCallback, useEffect, useState } from "react";
import { BookOpen, ChevronRight } from "lucide-react";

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

export interface DiagramStory {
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

/**
 * The story of a stored diagram: a plain summary, and where its guided tour (diagram-tour.tsx) starts. Its
 * explanation of each part shows with that part (diagram-inspector.tsx). Made on request and kept with the diagram.
 */
export function RepositoryStory({
  repository,
  enabled,
  onStory,
  onTour,
}: {
  repository: string;
  enabled: boolean;
  /** The story shown here; null while there is none. */
  onStory: (story: DiagramStory | null) => void;
  onTour: () => void;
}) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [story, setStory] = useState<DiagramStory | null>(null);
  const [error, setError] = useState<string | null>(null);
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

  useEffect(() => {
    onStory(story);
    return () => onStory(null);
  }, [onStory, story]);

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

      <div className={styles.controls}>
        {story.steps.length > 0 && (
          <button type="button" className={styles.primary} onClick={onTour}>
            Start the tour <ChevronRight aria-hidden size={16} />
          </button>
        )}
        <span className={styles.muted}>
          Click any part of the diagram to see what it does.
        </span>
      </div>
    </section>
  );
}
