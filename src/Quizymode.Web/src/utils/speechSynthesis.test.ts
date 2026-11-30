import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  beginSpeechSession,
  createSpeechUtterances,
  isSpeechSynthesisSupported,
  speakText,
  speakPhrases,
  stopSpeaking,
} from "./speechSynthesis";

const makeSpeechMock = () => ({
  cancel: vi.fn(),
  speak: vi.fn(),
  getVoices: vi.fn(() => []),
  addEventListener: vi.fn(),
  speaking: false,
  pending: false,
  paused: false,
});

describe("isSpeechSynthesisSupported", () => {
  afterEach(() => {
    stopSpeaking();
    vi.restoreAllMocks();
  });

  it("returns true when both APIs are present", () => {
    Object.defineProperty(window, "speechSynthesis", {
      value: makeSpeechMock(),
      configurable: true,
    });
    Object.defineProperty(window, "SpeechSynthesisUtterance", {
      value: class {},
      configurable: true,
    });
    expect(isSpeechSynthesisSupported()).toBe(true);
  });

  it("returns false when speechSynthesis is absent", () => {
    const win = window as unknown as Record<string, unknown>;
    const original = win.speechSynthesis;
    delete win.speechSynthesis;
    expect(isSpeechSynthesisSupported()).toBe(false);
    win.speechSynthesis = original;
  });

  it("returns false when SpeechSynthesisUtterance is absent", () => {
    Object.defineProperty(window, "speechSynthesis", {
      value: makeSpeechMock(),
      configurable: true,
    });
    const win = window as unknown as Record<string, unknown>;
    const original = win.SpeechSynthesisUtterance;
    delete win.SpeechSynthesisUtterance;
    expect(isSpeechSynthesisSupported()).toBe(false);
    win.SpeechSynthesisUtterance = original;
  });
});

describe("createSpeechUtterances", () => {
  beforeEach(() => {
    Object.defineProperty(window, "speechSynthesis", {
      value: makeSpeechMock(),
      configurable: true,
    });
    Object.defineProperty(window, "SpeechSynthesisUtterance", {
      value: class {
        text: string;
        lang = "";
        voice?: SpeechSynthesisVoice;

        constructor(text: string) {
          this.text = text;
        }
      },
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    stopSpeaking();
    vi.restoreAllMocks();
  });

  it("splits foreign phrase markup into a speech queue", () => {
    const utterances = createSpeechUtterances(
      "What does '{{ja-JP|こんにちは|konnichiwa|kon-NEE-chee-wah}}' mean?"
    );

    expect(utterances).toHaveLength(3);
    expect(utterances.map((utterance) => utterance.text)).toEqual([
      "What does '",
      "kon-NEE-chee-wah",
      "' mean?",
    ]);
    expect(utterances[1].text).not.toContain("ja-JP");
  });
});

describe("speakText", () => {
  let cancelMock: ReturnType<typeof vi.fn>;
  let speakMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    cancelMock = vi.fn();
    speakMock = vi.fn();
    Object.defineProperty(window, "speechSynthesis", {
      value: { cancel: cancelMock, speak: speakMock },
      configurable: true,
    });
    Object.defineProperty(window, "SpeechSynthesisUtterance", {
      value: class {
        text: string;
        constructor(text: string) {
          this.text = text;
        }
      },
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    stopSpeaking();
    vi.restoreAllMocks();
  });

  it("submits first speech synchronously without idle cancellation", () => {
    speakText("Hello world");
    expect(cancelMock).not.toHaveBeenCalled();
    expect(speakMock).toHaveBeenCalledOnce();
  });

  it("cancels without restarting when the same text is already playing", () => {
    const speechSynthesisMock = window.speechSynthesis as SpeechSynthesis;

    speakText("Hello world");
    Object.assign(speechSynthesisMock, { speaking: true });

    speakText("Hello world");

    expect(cancelMock).toHaveBeenCalledTimes(1);
    expect(speakMock).toHaveBeenCalledOnce();
  });

  it("passes trimmed text to the utterance", () => {
    speakText("  hello  ");
    const utterance = speakMock.mock.calls[0][0];
    expect(utterance.text).toBe("hello");
  });

  it("speaks parsed foreign phrases without reading markup", () => {
    speakText("What does '{{ja-JP|こんにちは|konnichiwa|kon-NEE-chee-wah}}' mean?");

    expect(speakMock).toHaveBeenCalledTimes(3);
    expect(speakMock.mock.calls.map(([utterance]) => utterance.text)).toEqual([
      "What does '",
      "kon-NEE-chee-wah",
      "' mean?",
    ]);
  });

  it("is a no-op when API is not available", () => {
    const win = window as unknown as Record<string, unknown>;
    delete win.speechSynthesis;
    speakText("Should not crash");
    expect(cancelMock).not.toHaveBeenCalled();
    expect(speakMock).not.toHaveBeenCalled();
  });
});

describe("stopSpeaking", () => {
  let cancelMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    cancelMock = vi.fn();
    Object.defineProperty(window, "speechSynthesis", {
      value: { cancel: cancelMock, speak: vi.fn() },
      configurable: true,
    });
    Object.defineProperty(window, "SpeechSynthesisUtterance", {
      value: class {},
      configurable: true,
    });
  });

  afterEach(() => {
    stopSpeaking();
    vi.restoreAllMocks();
  });

  it("calls cancel when supported", () => {
    stopSpeaking();
    expect(cancelMock).toHaveBeenCalledOnce();
  });

  it("is a no-op when API is not available", () => {
    const win = window as unknown as Record<string, unknown>;
    delete win.speechSynthesis;
    expect(() => stopSpeaking()).not.toThrow();
    expect(cancelMock).not.toHaveBeenCalled();
  });
});


describe("owned speech lifecycle", () => {
  beforeEach(() => {
    vi.stubGlobal("SpeechSynthesisUtterance", class {
      text: string;
      lang = "";
      constructor(text: string) { this.text = text; }
    });
    vi.stubGlobal("speechSynthesis", makeSpeechMock());
  });
  afterEach(() => { stopSpeaking(); vi.unstubAllGlobals(); });

  it("AC 9.3.5 segmented completion releases the right session and permits replay", () => {
    const synth = vi.mocked(window.speechSynthesis);
    speakText("English {{fr|bonjour|bon-ZHOOR}} after");
    const last = synth.speak.mock.calls[2][0];
    last.onend?.({} as SpeechSynthesisEvent);
    speakText("English {{fr|bonjour|bon-ZHOOR}} after");
    expect(synth.speak).toHaveBeenCalledTimes(6);
  });

  it("AC 9.3.5 parsed phrase calls preserve literal text, stop and replay", () => {
    const synth = vi.mocked(window.speechSynthesis);
    const segments = [{ type: "plain" as const, text: "A | B" }];
    speakPhrases(segments, "same-control");
    expect(synth.speak.mock.calls[0][0].text).toBe("A | B");
    speakPhrases(segments, "same-control");
    expect(synth.speak).toHaveBeenCalledTimes(1);
    speakPhrases(segments, "same-control");
    expect(synth.speak).toHaveBeenCalledTimes(2);
  });

  it("AC 9.3.5 late events and old owner cleanup cannot change the active session", () => {
    const first = beginSpeechSession();
    const end = vi.fn();
    const error = vi.fn();
    first.speak("old", end, error);
    const old = vi.mocked(window.speechSynthesis.speak).mock.calls[0][0];
    const current = beginSpeechSession();
    current.speak("new", vi.fn(), vi.fn());
    old.onend?.({} as SpeechSynthesisEvent);
    old.onerror?.({} as SpeechSynthesisErrorEvent);
    first.stop();
    expect(current.isCurrent()).toBe(true);
    expect(end).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });

  it("AC 9.3.4 discovers late and changed voices without waiting for an event", () => {
    const synth = vi.mocked(window.speechSynthesis);
    const input = { text: "native", languageCode: "ja-JP", pronunciation: "hello" };
    expect(createSpeechUtterances(input)[0].text).toBe("hello");
    const ja = { lang: "ja-JP" } as SpeechSynthesisVoice;
    synth.getVoices.mockReturnValue([ja]);
    expect(createSpeechUtterances(input)[0].voice).toBe(ja);
    synth.getVoices.mockReturnValue([]);
    expect(createSpeechUtterances(input)[0].text).toBe("hello");
  });

  it("AC 9.3.4 submits the selected iOS default voice on the first tap", () => {
    vi.spyOn(window.navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)");
    const synth = vi.mocked(window.speechSynthesis);
    const defaultVoice = { lang: "en-US", default: true } as SpeechSynthesisVoice;
    synth.getVoices.mockReturnValue([{ lang: "fr-FR" } as SpeechSynthesisVoice, defaultVoice]);

    const session = beginSpeechSession();
    session.speak("Read this question", vi.fn(), vi.fn());

    expect(synth.speak).toHaveBeenCalledOnce();
    expect(synth.speak.mock.calls[0][0]).toMatchObject({ voice: defaultVoice, lang: "en-US" });
    expect(synth.cancel).not.toHaveBeenCalled();
  });

  it("AC 9.3.4 uses the iPad locale without a marked default and still submits with no voices", () => {
    vi.spyOn(window.navigator, "platform", "get").mockReturnValue("MacIntel");
    const original = Object.getOwnPropertyDescriptor(window.navigator, "maxTouchPoints");
    Object.defineProperty(window.navigator, "maxTouchPoints", { configurable: true, value: 5 });
    try {
      vi.spyOn(window.navigator, "language", "get").mockReturnValue("en-CA");
      const synth = vi.mocked(window.speechSynthesis);
      const voice = { lang: "en-US" } as SpeechSynthesisVoice;
      synth.getVoices.mockReturnValue([{ lang: "fr-FR" } as SpeechSynthesisVoice, voice]);
      expect(createSpeechUtterances("Read this question")[0].voice).toBe(voice);

      synth.getVoices.mockReturnValue([]);
      beginSpeechSession().speak("Read this question", vi.fn(), vi.fn());
      expect(synth.speak).toHaveBeenCalledOnce();
      expect(synth.speak.mock.calls[0][0].voice).toBeUndefined();
    } finally {
      if (original) Object.defineProperty(window.navigator, "maxTouchPoints", original);
      else Reflect.deleteProperty(window.navigator, "maxTouchPoints");
    }
  });

  it("AC 9.3.6 matches compatible locales and keeps mixed surrounding text English", () => {
    vi.mocked(window.speechSynthesis.getVoices).mockReturnValue([{ lang: "fr-FR" }, { lang: "en-GB" }] as SpeechSynthesisVoice[]);
    const queue = createSpeechUtterances("Say {{fr-CA|bonjour|hello}} please");
    expect(queue.map((u) => u.lang)).toEqual(["en-GB", "fr-FR", "en-GB"]);
    expect(queue[1].text).toBe("bonjour");
  });
});
