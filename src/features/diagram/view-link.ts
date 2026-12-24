import { DIAGRAM_KIND_OPTIONS } from "./kinds";

/** The error code for a direct link to a repository with no stored map. */
export const NO_STORED_MAP = "NO_STORED_MAP";

const VIEWS = new Set([
  "map",
  "tour",
  ...DIAGRAM_KIND_OPTIONS.map((k) => k.id),
]);

/**
 * The view a repository address asks for after its `#`: the map, its tour or a
 * diagram type, such as `/ollama/ollama#tour`. Null for anything else. The
 * server never sees it, so the page, its cache and its canonical stay the same.
 */
export function readViewLink(): string | null {
  const view = window.location.hash.slice(1);
  return VIEWS.has(view) ? view : null;
}

/** Scroll to the linked view if it starts below the screen, as it does on phones. */
export function revealLinkedView(element: Element | null | undefined) {
  if (
    element &&
    element.getBoundingClientRect().top > window.innerHeight * 0.75
  )
    element.scrollIntoView({ block: "start" });
}
