"use client";

import { Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";

import { cn } from "~/lib/utils";

interface ThemeToggleProps {
  className?: string;
  /** Show the theme's name beside the icon (the phone menu). */
  labelled?: boolean;
  onToggle?: () => void;
}

/**
 * Both states are in the markup and CSS shows the one for the current theme
 * (the class next-themes sets before the first paint), so the control is right
 * from the start and matches the server's HTML.
 */
export function ThemeToggle({
  className,
  labelled = false,
  onToggle,
}: ThemeToggleProps) {
  const { resolvedTheme, setTheme } = useTheme();

  return (
    <button
      type="button"
      data-theme-toggle
      onClick={() => {
        setTheme(resolvedTheme === "dark" ? "light" : "dark");
        onToggle?.();
      }}
      className={cn(
        !labelled &&
          "inline-flex size-9 items-center justify-center rounded-sm text-[hsl(var(--foreground))] transition-colors duration-150 hover:bg-[hsl(var(--neo-subtle))]",
        className,
      )}
    >
      <span className={labelled ? "dark:hidden" : "sr-only dark:hidden"}>
        Switch to dark mode
      </span>
      <span
        className={
          labelled ? "hidden dark:inline" : "sr-only hidden dark:inline"
        }
      >
        Switch to light mode
      </span>
      <Moon className="size-[18px] dark:hidden" aria-hidden="true" />
      <Sun className="hidden size-[18px] dark:block" aria-hidden="true" />
    </button>
  );
}
