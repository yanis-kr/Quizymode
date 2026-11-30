/**
 * Minimal browser-based text-to-speech utilities using the Web Speech API.
 * All functions are safe to call in environments where the API is absent.
 */

import type { SpeakableText } from "@/utils/itemSpeech";
import {
  hasForeignPhrases,
  parseForeignPhrases,
  type Segment,
} from "@/utils/foreignPhrase";

export interface SpeechSession {
  speak: (input: string | SpeakableText | Segment[], onEnd: () => void, onError: () => void) => void;
  stop: () => void;
  isCurrent: () => boolean;
}

let activeSession: SpeechSession | null = null;
let activeTextKey: string | null = null;

function getAvailableVoices(): SpeechSynthesisVoice[] {
  return window.speechSynthesis.getVoices?.() ?? [];
}

/** Ownership survives gaps between utterances so switching controls cancels queued work. */
export function beginSpeechSession(onInterrupt: () => void = () => {}): SpeechSession {
  activeSession?.stop();
  let utterances: SpeechSynthesisUtterance[] = [];
  let generation = 0;
  const session: SpeechSession = {
    isCurrent: () => activeSession === session,
    stop: () => {
      if (activeSession !== session) return;
      activeSession = null;
      activeTextKey = null;
      generation += 1;
      utterances = [];
      if (isSpeechSynthesisSupported()) window.speechSynthesis.cancel();
      onInterrupt();
    },
    speak: (input, onEnd, onError) => {
      if (activeSession !== session || !isSpeechSynthesisSupported()) return;
      const currentGeneration = ++generation;
      utterances = Array.isArray(input)
        ? createSpeechUtterancesFromSegments(input)
        : createSpeechUtterances(input);
      if (utterances.length === 0) {
        onEnd();
        return;
      }
      const current = () => activeSession === session && generation === currentGeneration;
      for (const utterance of utterances) {
        utterance.onerror = () => {
          if (!current()) return;
          session.stop();
          onError();
        };
      }
      utterances[utterances.length - 1].onend = () => {
        if (!current()) return;
        generation += 1;
        utterances = [];
        onEnd();
      };
      try {
        // The first speak stays in the explicit click/resume call stack.
        for (const utterance of utterances) {
          if (!current()) break;
          window.speechSynthesis.speak(utterance);
        }
      } catch {
        if (!current()) return;
        session.stop();
        onError();
      }
    },
  };
  activeSession = session;
  return session;
}

export function isSpeechSynthesisSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "speechSynthesis" in window &&
    "SpeechSynthesisUtterance" in window
  );
}

/**
 * Cancels any in-progress speech, then speaks the given text.
 * If the API is not available, this is a no-op.
 */
export function createSpeechUtterance(input: string | SpeakableText): SpeechSynthesisUtterance | null {
  if (!isSpeechSynthesisSupported()) return null;

  const resolvedInput =
    typeof input === "string"
      ? { text: input }
      : input;
  const trimmedText = resolvedInput.text.trim();
  if (!trimmedText) return null;

  const utterance = new SpeechSynthesisUtterance(trimmedText);
  const requestedLanguage = resolvedInput.languageCode?.trim();
  const requestedPronunciation = resolvedInput.pronunciation?.trim();

  if (requestedLanguage) {
    utterance.lang = requestedLanguage;
  }

  const voices = getAvailableVoices();
  const { userAgent, platform, maxTouchPoints, language } = window.navigator;
  const isIos = /iPhone|iPad|iPod/.test(userAgent) || (platform === "MacIntel" && maxTouchPoints > 1);
  // Some iOS voice configurations do not speak when the utterance leaves its voice unset.
  const resolvedVoice = requestedLanguage
    ? findVoiceForLanguage(voices, requestedLanguage)
    : isIos
      ? voices.find((voice) => voice.default) ?? findVoiceForLanguage(voices, language) ?? voices[0]
      : null;

  if (resolvedVoice) {
    utterance.voice = resolvedVoice;
    utterance.lang = resolvedVoice.lang;
    return utterance;
  }

  if (requestedLanguage && requestedPronunciation) {
    utterance.text = requestedPronunciation;
    const fallbackVoice = findVoiceForLanguage(voices, window.navigator.language) ?? voices[0] ?? null;
    if (fallbackVoice) {
      utterance.voice = fallbackVoice;
      utterance.lang = fallbackVoice.lang;
    } else {
      utterance.lang = window.navigator.language || "en-US";
    }
  }

  return utterance;
}

function createSpeechUtterancesFromSegments(segments: Segment[]): SpeechSynthesisUtterance[] {
  return segments.flatMap((segment) => {
    const utterance =
      segment.type === "foreign"
        ? createSpeechUtterance({
            text: segment.text,
            languageCode: segment.lang,
            pronunciation: segment.pronunciation ?? segment.translit,
          })
        : createSpeechUtterance({ text: segment.text, languageCode: "en" });

    return utterance ? [utterance] : [];
  });
}

export function createSpeechUtterances(input: string | SpeakableText): SpeechSynthesisUtterance[] {
  if (!isSpeechSynthesisSupported()) return [];

  const resolvedInput =
    typeof input === "string"
      ? { text: input }
      : input;
  const trimmedText = resolvedInput.text.trim();
  if (!trimmedText) return [];

  if (hasForeignPhrases(trimmedText)) {
    return createSpeechUtterancesFromSegments(parseForeignPhrases(trimmedText));
  }

  const utterance = createSpeechUtterance(resolvedInput);
  return utterance ? [utterance] : [];
}

export function speakText(input: string | SpeakableText): void {
  if (!isSpeechSynthesisSupported()) return;
  const resolved = typeof input === "string" ? { text: input } : input;
  if (!resolved.text.trim()) return;
  const key = `${resolved.text.trim()}|${resolved.languageCode ?? ""}|${resolved.pronunciation ?? ""}`;
  if (activeTextKey === key && activeSession) {
    activeSession.stop();
    return;
  }
  const session = beginSpeechSession();
  activeTextKey = key;
  session.speak(input, session.stop, session.stop);
}

export function stopSpeaking(): void {
  if (activeSession) activeSession.stop();
  else if (isSpeechSynthesisSupported()) window.speechSynthesis.cancel();
}

export function speakPhrases(segments: Segment[], toggleKey: string): void {
  if (!isSpeechSynthesisSupported() || !segments.some((segment) => segment.text.trim())) return;
  if (activeTextKey === toggleKey && activeSession) {
    activeSession.stop();
    return;
  }
  const session = beginSpeechSession();
  activeTextKey = toggleKey;
  session.speak(segments, session.stop, session.stop);
}

function findVoiceForLanguage(
  voices: SpeechSynthesisVoice[],
  languageCode?: string | null
): SpeechSynthesisVoice | null {
  if (!languageCode) {
    return null;
  }

  const normalized = languageCode.toLowerCase();
  const baseLanguage = normalized.split("-")[0];

  return (
    voices.find((voice) => voice.lang.toLowerCase() === normalized) ??
    voices.find((voice) => voice.lang.toLowerCase().startsWith(`${normalized}-`)) ??
    voices.find((voice) => voice.lang.toLowerCase().split("-")[0] === baseLanguage) ??
    null
  );
}
