"use client";

import { useEffect, useRef, type RefObject } from "react";
import { ArrowRight, Check, ChevronLeft, Route, X } from "lucide-react";
import { useWorkspaceEscape } from "~/hooks/use-workspace-escape";
import { SourceFiles } from "./diagram-inspector";
import type { DiagramStory } from "./repository-story";
import { WorkspaceAction } from "./workspace-action";
import inspector from "./diagram-inspector.module.css";
import styles from "./diagram-tour.module.css";

/** The header's button for the tour, there only while there is a story to tell. */
export function DiagramTourButton({
  touring,
  buttonRef,
  onClick,
}: {
  touring: boolean;
  buttonRef: RefObject<HTMLButtonElement | null>;
  onClick: () => void;
}) {
  const Icon = touring ? X : Route;
  return (
    <WorkspaceAction>
      <button
        ref={buttonRef}
        type="button"
        className={styles.trigger}
        onClick={onClick}
      >
        <Icon size={17} aria-hidden="true" />
        <span>{touring ? "End tour" : "Take tour"}</span>
      </button>
    </WorkspaceAction>
  );
}

/** One step of the story, between the drawing and the dock. */
export function DiagramTour({
  steps,
  step,
  onStep,
  onEnd,
}: {
  steps: DiagramStory["steps"];
  step: number;
  onStep: (step: number) => void;
  onEnd: () => void;
}) {
  const panel = useRef<HTMLElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  useEffect(() => panel.current?.focus({ preventScroll: true }), []);
  useEffect(() => {
    if (body.current) body.current.scrollTop = 0;
  }, [step]);
  useWorkspaceEscape(onEnd);
  const { title, text, evidence } = steps[step]!;
  const last = step === steps.length - 1;
  return (
    <section
      ref={panel}
      tabIndex={-1}
      aria-label="Guided tour"
      className={`neo-panel ${inspector.inspector} ${styles.tour}`}
    >
      <div ref={body} className={styles.copy} aria-live="polite">
        <p className={inspector.context}>
          Guided tour <span aria-hidden="true">/</span> {step + 1} of{" "}
          {steps.length}
        </p>
        <h2>{title}</h2>
        <p className={inspector.lines}>{text}</p>
        <SourceFiles files={evidence} />
      </div>
      <div className={styles.controls}>
        <button
          type="button"
          className={styles.previous}
          aria-label="Previous step"
          disabled={step === 0}
          onClick={() => {
            // It is disabled on the first step, which would drop the focus.
            if (step === 1) next.current?.focus();
            onStep(step - 1);
          }}
        >
          <ChevronLeft size={18} aria-hidden="true" />
        </button>
        <button
          ref={next}
          type="button"
          className={styles.next}
          onClick={() => (last ? onEnd() : onStep(step + 1))}
        >
          {last ? "Finish" : "Next"}
          {last ? (
            <Check size={17} aria-hidden="true" />
          ) : (
            <ArrowRight size={17} aria-hidden="true" />
          )}
        </button>
      </div>
    </section>
  );
}
