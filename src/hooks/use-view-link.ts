"use client";

import { useCallback, useEffect, useState } from "react";

import { readViewLink } from "~/features/diagram/view-link";

/**
 * The view named in the address, and a way to drop it once the visitor picks
 * another, so a reload does not undo their choice.
 */
export function useViewLink() {
  const [view, setView] = useState<string | null>(null);

  useEffect(() => {
    const read = () => setView(readViewLink());
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);

  const clear = useCallback(() => {
    if (!readViewLink()) return;
    setView(null);
    window.history.replaceState(
      window.history.state,
      "",
      window.location.pathname + window.location.search,
    );
  }, []);

  return [view, clear] as const;
}
