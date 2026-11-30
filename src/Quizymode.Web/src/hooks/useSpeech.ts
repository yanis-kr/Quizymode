import { useCallback, useEffect, useRef, useState } from "react";
import { beginSpeechSession, isSpeechSynthesisSupported, type SpeechSession } from "@/utils/speechSynthesis";
import type { SpeakableText } from "@/utils/itemSpeech";

export function useSpeech() {
  const session = useRef<SpeechSession | null>(null);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const stop = useCallback(() => session.current?.stop(), []);
  const speak = useCallback((input: string | SpeakableText) => {
    if (!isSpeechSynthesisSupported()) return;
    if (session.current?.isCurrent()) {
      session.current.stop();
      return;
    }
    setError(null);
    const owned = beginSpeechSession(() => setIsSpeaking(false));
    session.current = owned;
    setIsSpeaking(true);
    owned.speak(input, owned.stop, () => setError("Speech could not play. Try again."));
  }, []);
  useEffect(() => () => session.current?.stop(), []);
  return { speak, stop, isSpeaking, error, isSupported: isSpeechSynthesisSupported() };
}
