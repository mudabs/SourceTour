"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { DialogTrigger } from "@radix-ui/react-dialog";
import { List, ScanEye, Search } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "~/components/ui/dialog";
import type { DiagramItem, DiagramItems } from "~/features/diagram/items";
import styles from "./diagram-index.module.css";

/** The line under a name: its file, or else what it is. */
const detail = ({ files, context }: DiagramItem) => files[0]?.path ?? context;

/**
 * Every part of the diagram on the stage, by name. The button sits in the
 * site header (header-client.tsx), the dialog over the page.
 */
export function DiagramIndex({
  title,
  items,
  selectedId,
  buttonRef,
  onPick,
}: {
  title: string;
  items: DiagramItems;
  selectedId: string | null;
  buttonRef: RefObject<HTMLButtonElement | null>;
  onPick: (id: string) => void;
}) {
  const [header, setHeader] = useState<Element | null>(null);
  useEffect(() => setHeader(document.getElementById("workspace-actions")), []);
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const picked = useRef(false);
  const list = useRef<HTMLDivElement>(null);
  if (!header) return null;
  const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
  // Numbered before filtering, so a part keeps its number.
  const rows = [...items].flatMap(([id, item], index) => {
    const text = [item.label, item.context, ...item.files.map((f) => f.path)]
      .join(" ")
      .toLowerCase();
    return words.every((word) => text.includes(word))
      ? [{ id, item, number: String(index + 1).padStart(2, "0") }]
      : [];
  });
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setFilter("");
        picked.current = false;
        setOpen(next);
      }}
    >
      {createPortal(
        <DialogTrigger
          ref={buttonRef}
          className={styles.trigger}
          aria-label="Diagram index"
        >
          <List size={18} aria-hidden="true" />
          <span>Index</span>
        </DialogTrigger>,
        header,
      )}
      <DialogContent
        ref={list}
        tabIndex={-1}
        className={styles.dialog}
        onOpenAutoFocus={(event) => {
          // Typing starts at once, but a phone's keyboard would cover the list.
          if (!window.matchMedia("(pointer: coarse)").matches) return;
          event.preventDefault();
          list.current?.focus();
        }}
        onCloseAutoFocus={(event) => {
          // The inspector has the focus of a part that was picked.
          if (picked.current) event.preventDefault();
        }}
      >
        <DialogTitle className={styles.title}>{title}</DialogTitle>
        <DialogDescription className="sr-only">
          Choose one to show it in the diagram.
        </DialogDescription>
        <label className={styles.search}>
          <Search size={15} aria-hidden="true" />
          <span className="sr-only">Filter by name or file</span>
          <input
            type="search"
            placeholder="Filter by name or file"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
          />
        </label>
        <p className="sr-only" role="status">
          {words.length > 0 && `${rows.length} of ${items.size} shown`}
        </p>
        {rows.length > 0 ? (
          <ul className={styles.list}>
            {rows.map(({ id, item, number }) => (
              <li key={id}>
                <button
                  type="button"
                  aria-current={id === selectedId || undefined}
                  onClick={() => {
                    setFilter("");
                    picked.current = true;
                    setOpen(false);
                    onPick(id);
                  }}
                >
                  <span className={styles.number}>{number}</span>
                  <span className={styles.name}>
                    {item.label}
                    <small>{detail(item)}</small>
                  </span>
                  <ScanEye size={17} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className={styles.none}>Nothing matches “{filter.trim()}”.</p>
        )}
      </DialogContent>
    </Dialog>
  );
}
