import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StreakBadge } from "./StreakBadge";

describe("StreakBadge (#1108)", () => {
  it("renders nothing at 0 (AC 1108.2)", () => {
    const { container } = render(<StreakBadge streak={0} playedToday />);
    expect(container).toBeEmptyDOMElement();
  });

  it("shows an aria-hidden flame, the number and no filled background (AC 1108.1)", () => {
    render(<StreakBadge streak={7} playedToday />);
    const button = screen.getByRole("button", { name: "7-day streak" });
    expect(button).toHaveTextContent("7");
    expect(button.className).not.toMatch(/\bbg-/);
    const flame = screen.getByTestId("streak-flame");
    expect(flame).toHaveAttribute("aria-hidden", "true");
    expect(flame.getAttribute("class")).toContain("text-orange-ink");
    expect(flame).toHaveAttribute("data-dimmed", "false");
  });

  it("uses the singular accessible name at 1 and the unit in the full variant (AC 1108.1)", () => {
    const { rerender } = render(<StreakBadge streak={1} playedToday variant="full" />);
    expect(screen.getByRole("button", { name: "1-day streak" })).toHaveTextContent("1 day");
    rerender(<StreakBadge streak={365} playedToday variant="full" />);
    expect(screen.getByRole("button", { name: "365-day streak" })).toHaveTextContent("365 days");
  });

  it("opens the explanation by keyboard focus and by tap, dimmed when today is not counted (AC 1108.3)", async () => {
    const user = userEvent.setup();
    render(<StreakBadge streak={3} playedToday={false} />);
    expect(screen.getByTestId("streak-flame")).toHaveAttribute("data-dimmed", "true");
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    await user.tab();
    expect(screen.getByRole("tooltip")).toHaveTextContent("Play today to keep your 3-day streak");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    fireEvent.blur(screen.getByRole("button"));
    fireEvent.click(screen.getByRole("button"));
    expect(screen.getByRole("tooltip")).toHaveTextContent("Play today to keep your 3-day streak");
  });

  it("keeps the explanation open after a real click and closes it on Escape (AC 1108.3)", async () => {
    const user = userEvent.setup();
    render(<StreakBadge streak={3} playedToday />);
    await user.click(screen.getByRole("button"));
    expect(screen.getByRole("tooltip")).toBeInTheDocument();
    expect(screen.getByRole("button")).toHaveAttribute("aria-expanded", "true");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("closes the explanation on a pointerdown outside, not inside (AC 1108.3)", () => {
    render(<StreakBadge streak={4} playedToday />);
    const button = screen.getByRole("button", { name: "4-day streak" });
    fireEvent.click(button);
    expect(screen.getByRole("tooltip")).toBeInTheDocument();

    fireEvent.pointerDown(button);
    expect(screen.getByRole("tooltip")).toBeInTheDocument();

    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });
});
