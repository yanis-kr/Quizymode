import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { StudyShell } from "./StudyShell";
import { simulateTranslation, visibleText } from "@/test/simulateTranslation";

vi.mock("@/components/ItemRatingsComments", () => ({
  default: () => <div>Ratings</div>,
}));

vi.mock("@/components/ItemCollectionControls", () => ({
  ItemCollectionControls: () => <div>Collections</div>,
}));

const item = {
  id: "item-1",
  category: "science",
  isPrivate: false,
  question: "Question",
  correctAnswer: "Answer",
  incorrectAnswers: ["A", "B", "C"],
  explanation: "Explanation",
  createdAt: "2026-03-22T00:00:00Z",
  keywords: [],
  collections: [],
};

describe("StudyShell", () => {
  it("shows a compact hint without rendering a large title when title is omitted", () => {
    render(
      <MemoryRouter>
        <StudyShell
          description="Tap the card to see the answer."
          currentIndex={0}
          totalCount={3}
          onPrev={() => {}}
          onNext={() => {}}
          isPrevDisabled={true}
          isNextDisabled={false}
          currentItem={item}
          onOpenComments={() => {}}
          onOpenManageCollections={() => {}}
          isAuthenticated={false}
        >
          <div>Body</div>
        </StudyShell>
      </MemoryRouter>
    );

    expect(
      screen.getByText(/Tap the card to see the answer/i)
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: /Flashcards Mode/i })
    ).not.toBeInTheDocument();
  });

  it("AC 3.6.50 passes the current quiz URL to question details so the user can return to the same card (#923)", () => {
    render(
      <MemoryRouter initialEntries={["/quiz/collections/collection-1/sample+collection/item/item-1?keywords=space"]}>
        <StudyShell
          currentIndex={0}
          totalCount={3}
          onPrev={() => {}}
          onNext={() => {}}
          isPrevDisabled={true}
          isNextDisabled={false}
          currentItem={item}
          navigationContext={{
            mode: "quiz",
            collectionId: "collection-1",
            currentIndex: 0,
            itemIds: ["item-1"],
          }}
          onOpenComments={() => {}}
          onOpenManageCollections={() => {}}
          isAuthenticated={false}
        >
          <div>Body</div>
        </StudyShell>
      </MemoryRouter>
    );

    expect(screen.getByTitle(/view question details/i)).toHaveAttribute(
      "href",
      "/items/item-1?return=%2Fquiz%2Fcollections%2Fcollection-1%2Fsample%2Bcollection%2Fitem%2Fitem-1%3Fkeywords%3Dspace&returnMode=quiz"
    );
  });

  it.each([false, true])("AC 3.6.42 AC 3.6.44 header arrows follow hideArrows=%s; counter and bottom buttons stay", (hideArrows) => {
    render(
      <MemoryRouter>
        <StudyShell
          currentIndex={1}
          totalCount={3}
          onPrev={() => {}}
          onNext={() => {}}
          isPrevDisabled={false}
          isNextDisabled={false}
          hideArrows={hideArrows}
          currentItem={item}
          onOpenComments={() => {}}
          onOpenManageCollections={() => {}}
          isAuthenticated={false}
        >
          <div>Body</div>
        </StudyShell>
      </MemoryRouter>
    );

    expect(screen.queryAllByTitle(/^(Previous|Next) question$/)).toHaveLength(hideArrows ? 0 : 2);
    expect(screen.getByText("2 of 3")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Previous" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Next" })).toBeEnabled();
  });

  it("labels Next as Finish on the button and the chevron, and shows the round label", () => {
    render(
      <MemoryRouter>
        <StudyShell
          currentIndex={1}
          totalCount={2}
          onPrev={() => {}}
          onNext={() => {}}
          nextLabel="Finish"
          roundLabel="Still learning"
          isPrevDisabled={false}
          isNextDisabled={false}
          currentItem={item}
          onOpenComments={() => {}}
          onOpenManageCollections={() => {}}
          isAuthenticated={false}
        >
          <div>Body</div>
        </StudyShell>
      </MemoryRouter>
    );

    expect(screen.getAllByRole("button", { name: "Finish" })).toHaveLength(2);
    expect(screen.getByTitle("Finish")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Next" })).toBeNull();
    expect(screen.getByLabelText("2 of 2, Still learning round")).toHaveTextContent("2 of 2");
    expect(screen.getByText("Still learning")).toBeInTheDocument();
  });

  it("AC 3.6.49 AC 3.6.50 names the arrows and the details icon with question, and the arrows still move (#923)", () => {
    const onPrev = vi.fn();
    const onNext = vi.fn();
    render(
      <MemoryRouter>
        <StudyShell
          currentIndex={1}
          totalCount={3}
          onPrev={onPrev}
          onNext={onNext}
          isPrevDisabled={false}
          isNextDisabled={false}
          currentItem={item}
          onOpenComments={() => {}}
          onOpenManageCollections={() => {}}
          isAuthenticated={false}
        >
          <div>Body</div>
        </StudyShell>
      </MemoryRouter>
    );

    expect(screen.getByTitle("View question details")).toHaveAttribute("href", expect.stringMatching(/^\/items\/item-1/));
    expect(screen.queryByTitle(/\bitem\b/i)).toBeNull();
    screen.getByTitle("Previous question").click();
    screen.getByTitle("Next question").click();
    expect(onPrev).toHaveBeenCalledTimes(1);
    expect(onNext).toHaveBeenCalledTimes(1);
  });

  it("#1090 updates the position counter after the page was translated", () => {
    const shell = (currentIndex: number) => (
      <MemoryRouter>
        <StudyShell
          currentIndex={currentIndex}
          totalCount={3}
          onPrev={() => {}}
          onNext={() => {}}
          isPrevDisabled={false}
          isNextDisabled={false}
          currentItem={item}
          onOpenComments={() => {}}
          onOpenManageCollections={() => {}}
          isAuthenticated={false}
        >
          <div>Body</div>
        </StudyShell>
      </MemoryRouter>
    );
    const { container, rerender } = render(shell(0));
    simulateTranslation(container);

    rerender(shell(1));

    expect(visibleText(container)).toContain("2 of 3");
    expect(visibleText(container)).not.toContain("1 of 3");
  });
});
