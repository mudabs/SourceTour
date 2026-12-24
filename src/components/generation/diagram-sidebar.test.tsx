import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import * as Dialog from "@radix-ui/react-dialog";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DIAGRAM_KIND_OPTIONS,
  type DiagramKindOption,
} from "~/features/diagram/kinds";
import { groupDiagrams } from "./diagram-groups";
import { DiagramSidebar } from "./diagram-sidebar";

vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);
afterEach(cleanup);

const kind = (id: string) =>
  DIAGRAM_KIND_OPTIONS.find((option) => option.id === id)!;
const unplaced: DiagramKindOption = {
  id: "later",
  label: "Later type",
  description: "",
};
const outline = (kinds: readonly DiagramKindOption[]) =>
  groupDiagrams(kinds).map(({ label, rows }) => [
    label,
    ...rows.map((row) => row.label),
  ]);
const button = (name: string) => screen.getByRole("button", { name });

function show({
  kinds = DIAGRAM_KIND_OPTIONS,
  selected = null as DiagramKindOption | null,
  disabled = false,
} = {}) {
  const onSelect = vi.fn();
  render(
    <Dialog.Root>
      <DiagramSidebar
        kinds={kinds}
        selected={selected}
        disabled={disabled}
        onSelect={onSelect}
        drawerOpen={false}
        onDrawerClose={vi.fn()}
      />
    </Dialog.Root>,
  );
  return onSelect;
}

describe("diagram groups", () => {
  // A new type must be placed in diagram-groups.ts: this fails under "Other".
  it("places every registered type once, in the design's order", () => {
    expect(outline(DIAGRAM_KIND_OPTIONS)).toEqual([
      [
        "System",
        "Architecture map",
        "C4 context",
        "C4 containers",
        "Deployment",
      ],
      ["Code", "Folder map", "File dependencies", "Class diagram"],
      ["Data", "Entity relationships", "Data flow"],
      ["Behavior", "Use cases", "Sequence", "Activity", "State machine"],
    ]);
  });

  it("leaves out missing types and empty groups, and lists an unplaced type last", () => {
    expect(outline([unplaced, kind("sequence"), kind("class")])).toEqual([
      ["System", "Architecture map"],
      ["Code", "Class diagram"],
      ["Behavior", "Sequence"],
      ["Other", "Later type"],
    ]);
  });
});

describe("diagram sidebar", () => {
  it("counts the offered types and marks the current one", () => {
    show({ kinds: [kind("erd"), unplaced], selected: kind("erd") });
    expect(screen.getByText("3")).toBeVisible();
    expect(
      screen
        .getAllByRole("button", { pressed: true })
        .map((row) => row.textContent),
    ).toEqual(["Entity relationships"]);
    expect(
      within(screen.getByRole("group", { name: "Data" })).getAllByRole(
        "button",
      ),
    ).toHaveLength(2);
  });

  it("selects another type, and does nothing for the current one", () => {
    const onSelect = show();
    fireEvent.click(button("Architecture map"));
    expect(onSelect).not.toHaveBeenCalled();
    fireEvent.click(button("C4 context"));
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(kind("c4-context"));
  });

  it("folds a group and says when it holds the current type", () => {
    const onSelect = show({ selected: kind("class") });
    for (const name of ["System", "Code", "Data", "Behavior"])
      expect(button(name)).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(button("Code"));
    expect(button("Code, has the current diagram")).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    fireEvent.click(button("Data"));
    expect(button("Data")).toHaveAttribute("aria-expanded", "false");
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("collapses to a rail that names its icons and restores the folded groups", async () => {
    const onSelect = show();
    fireEvent.click(button("Data"));
    fireEvent.click(button("Collapse diagrams"));
    expect(button("Expand diagrams")).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(button("Data flow"));
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(kind("data-flow"));
    button("Sequence").focus();
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Sequence");
    fireEvent.click(button("Expand diagrams"));
    expect(button("Data")).toHaveAttribute("aria-expanded", "false");
    expect(button("Code")).toHaveAttribute("aria-expanded", "true");
  });

  it("still folds while types cannot be chosen yet", () => {
    show({ disabled: true });
    expect(button("Sequence")).toBeDisabled();
    fireEvent.click(button("Behavior"));
    expect(button("Behavior")).toHaveAttribute("aria-expanded", "false");
  });
});
