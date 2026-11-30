import { useState, useRef, useEffect, useCallback } from "react";
import { beginSpeechSession, isSpeechSynthesisSupported, type SpeechSession } from "@/utils/speechSynthesis";
import type { ItemSpeechSupport } from "@/types/api";

interface ListenItem {
  id?: string;
  question: string;
  questionSpeech?: ItemSpeechSupport | null;
  correctAnswer: string;
  correctAnswerSpeech?: ItemSpeechSupport | null;
}
export type ListenAllState = "idle" | "playing" | "paused";

export function useListenAll<T extends ListenItem>(items: T[], isAnswerAudible?: (item: T) => boolean, scopeKey?: string) {
  const [listenState, setListenState] = useState<ListenAllState>("idle");
  const [currentIndex, setCurrentIndex] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const index = useRef(0);
  const state = useRef<ListenAllState>("idle");
  const session = useRef<SpeechSession | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const next = useRef<() => void>(() => {});
  const latest = useRef({ items, isAnswerAudible });
  useEffect(() => {
    latest.current = { items, isAnswerAudible };
  }, [items, isAnswerAudible]);
  const clearTimer = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  }, []);
  const stop = useCallback(() => {
    clearTimer();
    session.current?.stop();
    state.current = "idle";
    setListenState("idle");
    index.current = 0;
    setCurrentIndex(0);
  }, [clearTimer]);

  // eslint-disable-next-line react-hooks/refs
  next.current = () => {
    const owned = session.current;
    if (!owned?.isCurrent() || state.current !== "playing") return;
    const item = latest.current.items[index.current];
    if (!item) {
      stop();
      return;
    }
    setCurrentIndex(index.current);
    const active = () => owned.isCurrent() && state.current === "playing";
    const schedule = (work: () => void, delay: number) => {
      timer.current = setTimeout(() => {
        if (active()) work();
      }, delay);
    };
    const advance = () => {
      index.current += 1;
      if (index.current >= latest.current.items.length) stop();
      else schedule(() => next.current(), 800);
    };
    const fail = () => {
      stop();
      setError("Speech could not play. Try Listen All again.");
    };
    const answerHidden = () => latest.current.isAnswerAudible?.(item) === false;
    owned.speak({ text: item.question, ...item.questionSpeech }, () => {
      if (!active()) return;
      if (answerHidden()) {
        advance();
        return;
      }
      schedule(() => {
        if (answerHidden()) {
          advance();
          return;
        }
        owned.speak({ text: item.correctAnswer, ...item.correctAnswerSpeech }, advance, fail);
      }, 2000);
    }, fail);
  };

  const play = useCallback((restart: boolean) => {
    if (!isSpeechSynthesisSupported()) return;
    clearTimer();
    if (restart) index.current = 0;
    setError(null);
    session.current = beginSpeechSession(() => {
      clearTimer();
      state.current = "idle";
      setListenState("idle");
    });
    state.current = "playing";
    setListenState("playing");
    next.current();
  }, [clearTimer]);
  const handleButton = useCallback(() => {
    if (state.current === "playing") {
      clearTimer();
      session.current?.stop();
      state.current = "paused";
      setListenState("paused");
    } else play(state.current === "idle");
  }, [clearTimer, play]);
  const scope = JSON.stringify(items.map((item) => [item.id, item.question, item.questionSpeech, item.correctAnswer, item.correctAnswerSpeech]));
  useEffect(() => () => {
    clearTimer();
    session.current?.stop();
  }, [scope, scopeKey, clearTimer]);

  return { listenState, currentIndex, handleButton, stop, error, isSupported: isSpeechSynthesisSupported() };
}
