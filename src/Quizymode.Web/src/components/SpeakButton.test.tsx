import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SpeakButton } from "./SpeakButton";
import { useSpeech } from "@/hooks/useSpeech";

describe("SpeakButton", () => {
  beforeEach(() => {
    vi.stubGlobal("SpeechSynthesisUtterance", class {
      text: string;
      constructor(text: string) { this.text = text; }
    });
    vi.stubGlobal("speechSynthesis", { speak: vi.fn(), cancel: vi.fn(), getVoices: () => [] });
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it("AC 9.3.5 click submits immediately, same button stops and retry replays", () => {
    render(<SpeakButton text="hello" isSupported />);
    const button = screen.getByRole("button", { name: "Read aloud" });
    fireEvent.click(button);
    expect(window.speechSynthesis.speak).toHaveBeenCalledTimes(1);
    expect(window.speechSynthesis.cancel).not.toHaveBeenCalled();
    expect(button).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(button);
    expect(button).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(button);
    expect(window.speechSynthesis.speak).toHaveBeenCalledTimes(2);
  });

  it("AC 9.3.5 support-only consumers cannot cancel active speech", () => {
    function SupportOnly() { useSpeech(); return null; }
    const { rerender } = render(<><SpeakButton text="hello" isSupported /><SupportOnly /></>);
    fireEvent.click(screen.getByRole("button"));
    rerender(<><SpeakButton text="hello" isSupported /></>);
    expect(window.speechSynthesis.cancel).not.toHaveBeenCalled();
  });

  it("AC 9.3.7 errors are announced and the same action retries", () => {
    render(<SpeakButton text="hello" isSupported />);
    fireEvent.click(screen.getByRole("button"));
    const utterance = vi.mocked(window.speechSynthesis.speak).mock.calls[0][0];
    act(() => utterance.onerror?.({} as SpeechSynthesisErrorEvent));
    expect(screen.getByRole("alert")).toHaveTextContent("Try again");
    fireEvent.click(screen.getByRole("button"));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(window.speechSynthesis.speak).toHaveBeenCalledTimes(2);
  });
});
