"use client";

import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

/** Puts the diagram's own buttons in the site header (header-client.tsx). */
export function WorkspaceAction({ children }: { children: ReactNode }) {
  const [header, setHeader] = useState<Element | null>(null);
  useEffect(() => setHeader(document.getElementById("workspace-actions")), []);
  return header && createPortal(children, header);
}
