"use client";

import { useEffect, useRef } from "react";
import { ArrowUpRight, FileText, X } from "lucide-react";
import type { DiagramItem, DiagramItemFile } from "~/features/diagram/items";
import type { StoryParts } from "./repository-story";
import shell from "./shell.module.css";
import styles from "./diagram-inspector.module.css";

function SourceFiles({ files }: { files: readonly DiagramItemFile[] }) {
  if (files.length === 0) return null;
  return (
    <ul className={styles.files} aria-label="Files">
      {files.map(({ path, url }) => {
        const name = (
          <>
            <FileText size={15} aria-hidden="true" />
            <span>{path}</span>
          </>
        );
        return (
          <li key={url ?? path}>
            {url ? (
              <a href={url} target="_blank" rel="noopener noreferrer">
                {name}
                <ArrowUpRight size={14} aria-hidden="true" />
              </a>
            ) : (
              <span>{name}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** What is known about the selected part, between the drawing and the dock. */
export function DiagramInspector({
  item,
  selection,
  onClose,
  explained,
}: {
  item: DiagramItem;
  /** A new one moves the focus here, also for the part already shown. */
  selection: object;
  onClose: () => void;
  /** What the story says about this part, which it says instead of the map. */
  explained?: StoryParts[string];
}) {
  const panel = useRef<HTMLElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const lines = explained ? [explained.text] : item.lines;
  const cited = explained?.evidence ?? [];
  // A file the story cites keeps the story's link: the text was read there.
  const files = [
    ...item.files.filter(({ path }) => !cited.some((f) => f.path === path)),
    ...cited,
  ];
  useEffect(() => {
    panel.current?.focus({ preventScroll: true });
    if (body.current) body.current.scrollTop = 0;
  }, [selection]);
  useEffect(() => {
    // On the window, so whatever is open above it has taken its Escape first.
    const escape = (event: KeyboardEvent) => {
      const target = event.target as Element;
      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        (target === document.body ||
          target.closest("[data-repository-workspace]"))
      )
        onClose();
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [onClose]);
  return (
    <section
      ref={panel}
      tabIndex={-1}
      aria-label={`About ${item.label}`}
      className={`neo-panel ${styles.inspector}`}
    >
      <div className={styles.head}>
        <p className={styles.context}>{item.context}</p>
        <h2>{item.label}</h2>
        <button
          type="button"
          className={shell.close}
          aria-label="Close details"
          onClick={onClose}
        >
          <X size={18} aria-hidden="true" />
        </button>
      </div>
      <div ref={body} className={styles.body}>
        {lines.length > 0 && (
          <ul className={styles.lines}>
            {lines.map((line, index) => (
              <li key={index}>{line}</li>
            ))}
          </ul>
        )}
        {item.connections && <p className={styles.lines}>{item.connections}</p>}
        {explained && (
          <p className={styles.basis}>
            {explained.grounded
              ? "Based on this part's own code"
              : "Based on the diagram; its own code was not read"}
          </p>
        )}
        <SourceFiles files={files} />
      </div>
    </section>
  );
}
