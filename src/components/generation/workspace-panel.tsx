import type { ReactNode } from "react";
import { X } from "lucide-react";
import styles from "./shell.module.css";

/**
 * The one optional panel between the drawing and the zoom dock. Closing it
 * gives the focus back to the button that opens it.
 */
export function WorkspacePanel({
  id,
  label,
  open,
  large = false,
  onClose,
  children,
}: {
  id: string;
  /** Names the panel, when what is inside does not name itself. */
  label?: string;
  open: boolean;
  large?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <div
      id={id}
      role={label && "region"}
      aria-label={label}
      className={`neo-panel ${styles.panel}`}
      data-large={large}
      hidden={!open}
    >
      <div className={styles.panelBody}>{children}</div>
      <button
        type="button"
        className={styles.close}
        aria-label="Close panel"
        onClick={() => {
          onClose();
          document
            .querySelector<HTMLElement>(`[aria-controls="${id}"]`)
            ?.focus();
        }}
      >
        <X size={18} aria-hidden="true" />
      </button>
    </div>
  );
}
