import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { ThemeToggle } from "~/components/theme-toggle";
import { CSPostHogProvider } from "./providers";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("~/features/credentials/api", () => ({
  migrateLegacyCredentialStorage: () => Promise.resolve(false),
}));

const KEY = "gitdiagram-theme";

function open(device: "dark" | "light") {
  vi.stubGlobal("matchMedia", () => ({
    matches: device === "dark",
    addListener: vi.fn(),
    removeListener: vi.fn(),
  }));
  render(
    <CSPostHogProvider>
      <ThemeToggle />
    </CSPostHogProvider>,
  );
  return document.documentElement.classList;
}

beforeEach(() => {
  localStorage.clear();
  document.documentElement.className = "";
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it.each(["dark", "light"] as const)(
  "follows a %s device on the first visit and saves nothing",
  (device) => {
    expect(open(device)).toContain(device);
    expect(localStorage.getItem(KEY)).toBeNull();
  },
);

it.each([
  ["dark", "light"],
  ["light", "dark"],
] as const)("on a %s device keeps a saved %s theme", (device, saved) => {
  localStorage.setItem(KEY, saved);
  expect(open(device)).toContain(saved);
});

it("switches from the device's theme and saves the choice", () => {
  const theme = open("dark");
  fireEvent.click(screen.getByRole("button"));
  expect(theme).toContain("light");
  expect(localStorage.getItem(KEY)).toBe("light");
});
