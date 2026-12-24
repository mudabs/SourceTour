"use client";

import { Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";

/**
 * Both states are in the markup and CSS shows the one for the current theme
 * (the class next-themes sets before the first paint), so the control is right
 * from the start and matches the server's HTML.
 */
export function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme();

  return (
    <button
      type="button"
      data-theme-toggle
      onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}
      className="relative inline-flex size-9 items-center justify-center rounded-md transition-colors duration-150 after:absolute after:-inset-x-0.5 after:-inset-y-1.5 hover:bg-[hsl(var(--neo-subtle))]"
    >
      <span className="sr-only dark:hidden">Switch to dark mode</span>
      <span className="sr-only hidden dark:inline">Switch to light mode</span>
      <Moon className="size-[18px] dark:hidden" aria-hidden="true" />
      <Sun className="hidden size-[18px] dark:block" aria-hidden="true" />
    </button>
  );
}
