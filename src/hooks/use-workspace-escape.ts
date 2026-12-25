"use client";

import { useEffect } from "react";

/** Escape for what is open in the workspace, after anything open above it. */
export function useWorkspaceEscape(onEscape: () => void) {
  useEffect(() => {
    // On the window, so whatever is open above has taken its Escape first.
    const escape = (event: KeyboardEvent) => {
      const target = event.target as Element;
      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        (target === document.body ||
          target.closest("[data-repository-workspace], #workspace-actions"))
      )
        onEscape();
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [onEscape]);
}
