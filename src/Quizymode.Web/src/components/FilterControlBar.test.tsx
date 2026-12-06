import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { FilterControlBar } from "./FilterControlBar";

describe("FilterControlBar", () => {
  it("renders the middle action between Filters and Map", () => {
    render(
      <FilterControlBar
        hasActiveFilters={false}
        onOpenFilters={() => {}}
        middleSlot={
          <button type="button">
            Add
          </button>
        }
        onOpenMap={() => {}}
      />
    );

    const filtersButton = screen.getByRole("button", { name: /filters/i });
    const addButton = screen.getByRole("button", { name: "Add" });
    const mapButton = screen.getByRole("button", { name: "Map" });

    expect(
      filtersButton.compareDocumentPosition(addButton) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(
      addButton.compareDocumentPosition(mapButton) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
  });

  it("keeps a wrapping layout so sort controls can move without overflowing", () => {
    const { container } = render(
      <FilterControlBar
        hasActiveFilters={true}
        activeFilterCount={2}
        onOpenFilters={() => {}}
        onOpenMap={() => {}}
        sortBy="name"
        onSortChange={() => {}}
        sortOptions={[
          { value: "name", label: "Name" },
          { value: "count", label: "Question count" },
        ]}
      />
    );

    const root = container.firstChild as HTMLElement;
    expect(root.className).toContain("flex-wrap");
  });

  it("renders the Show answers toggle with a stable label, aria-pressed and a 44px target", () => {
    const onToggle = vi.fn();
    const { rerender } = render(
      <FilterControlBar hasActiveFilters={false} onOpenFilters={() => {}} showAnswers={false} onToggleShowAnswers={onToggle} />
    );

    const toggle = screen.getByRole("button", { name: "Show answers" });
    expect(toggle).toHaveAttribute("type", "button");
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(toggle.className).toContain("min-h-[44px]");
    expect(toggle.querySelector("svg")).toBeNull();
    fireEvent.click(toggle);
    expect(onToggle).toHaveBeenCalledTimes(1);

    rerender(
      <FilterControlBar hasActiveFilters={false} onOpenFilters={() => {}} showAnswers onToggleShowAnswers={onToggle} />
    );
    const pressed = screen.getByRole("button", { name: /show answers/i });
    expect(pressed).toHaveAttribute("aria-pressed", "true");
    expect(pressed).toHaveTextContent("✓");
  });

  it("disables the toggle while the saved setting loads", () => {
    render(
      <FilterControlBar
        hasActiveFilters={false}
        onOpenFilters={() => {}}
        showAnswers={false}
        onToggleShowAnswers={() => {}}
        showAnswersDisabled
      />
    );

    expect(screen.getByRole("button", { name: "Show answers" })).toBeDisabled();
  });

  it("titles Listen All for questions only while answers are hidden", () => {
    const { rerender } = render(
      <FilterControlBar
        hasActiveFilters={false}
        onOpenFilters={() => {}}
        showAnswers={false}
        onToggleShowAnswers={() => {}}
        listenAllState="idle"
        onListenAll={() => {}}
      />
    );
    expect(screen.getByTitle("Listen to all questions (answers hidden)")).toBeInTheDocument();

    rerender(
      <FilterControlBar
        hasActiveFilters={false}
        onOpenFilters={() => {}}
        showAnswers
        onToggleShowAnswers={() => {}}
        listenAllState="idle"
        onListenAll={() => {}}
      />
    );
    expect(screen.getByTitle("Listen to all questions (TTS)")).toBeInTheDocument();
  });
  describe("Shuffle (#996)", () => {
    const renderBar = (props: { shuffleActive?: boolean; shuffleBusy?: boolean; onShuffle?: () => void }) =>
      render(
        <FilterControlBar
          hasActiveFilters={false}
          onOpenFilters={() => {}}
          showAnswers={false}
          onToggleShowAnswers={() => {}}
          listenAllState="idle"
          onListenAll={() => {}}
          {...props}
        />
      );

    it("AC 3.5.27 renders no Shuffle button without a handler", () => {
      renderBar({});
      expect(screen.queryByRole("button", { name: /shuffle/i })).not.toBeInTheDocument();
    });

    it("AC 3.5.23 places Shuffle after Show answers and before Listen All, with a 44 px target", () => {
      renderBar({ onShuffle: () => {} });
      const toggle = screen.getByRole("button", { name: "Show answers" });
      const shuffle = screen.getByRole("button", { name: "Shuffle" });
      const listen = screen.getByTitle("Listen to all questions (answers hidden)");
      expect(toggle.compareDocumentPosition(shuffle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(shuffle.compareDocumentPosition(listen) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(shuffle.className).toContain("min-h-[44px]");
      expect(shuffle.className).toContain("min-w-[44px]");
      expect(shuffle).not.toHaveAttribute("aria-pressed");
    });

    it("AC 3.5.23 reads Reshuffle with the active style while a seed is active", () => {
      renderBar({ onShuffle: () => {}, shuffleActive: true });
      const button = screen.getByRole("button", { name: "Reshuffle" });
      expect(button.className).toContain("bg-indigo-50");
      expect(button).toHaveTextContent("Reshuffle");
    });

    it("AC 3.5.27 ignores clicks while busy and stays focusable", () => {
      const onShuffle = vi.fn();
      renderBar({ onShuffle, shuffleBusy: true });
      const button = screen.getByRole("button", { name: "Shuffle" });
      expect(button).toHaveAttribute("aria-disabled", "true");
      expect(button).not.toBeDisabled();
      fireEvent.click(button);
      expect(onShuffle).not.toHaveBeenCalled();
    });

    it("AC 3.5.23 calls the handler on click", () => {
      const onShuffle = vi.fn();
      renderBar({ onShuffle });
      fireEvent.click(screen.getByRole("button", { name: "Shuffle" }));
      expect(onShuffle).toHaveBeenCalledTimes(1);
    });
  });
});
