import { SpeakerWaveIcon } from "@heroicons/react/24/outline";
import type { ItemSpeechSupport } from "@/types/api";
import { toSpeakableText } from "@/utils/itemSpeech";
import { useEffect } from "react";
import { useSpeech } from "@/hooks/useSpeech";

interface SpeakButtonProps {
  text: string;
  speech?: ItemSpeechSupport | null;
  isSupported: boolean;
  label?: string;
}

/**
 * A compact icon button that reads `text` aloud via browser TTS.
 * Automatically handles inline foreign-phrase markup ({{lang|native|...}}) by
 * speaking each segment in its own language voice.
 * Renders nothing when the Web Speech API is not available.
 */
export function SpeakButton({
  text,
  speech,
  isSupported,
  label = "Read aloud",
}: SpeakButtonProps) {
  const { speak, stop, isSpeaking, error } = useSpeech();
  useEffect(() => stop, [text, speech?.languageCode, speech?.pronunciation, isSupported, stop]);
  if (!isSupported) return null;

  const handleClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    speak(toSpeakableText(text, speech));
  };

  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <button
        type="button"
        onClick={handleClick}
        title={label}
        aria-label={label}
        aria-pressed={isSpeaking}
        className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded p-1 text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-600 focus:outline-none focus-visible:ring-1 focus-visible:ring-indigo-500"
      >
        <SpeakerWaveIcon className="h-4 w-4" />
      </button>
      {error && (
        <span role="alert" className="max-w-48 text-xs text-red-700">{error}</span>
      )}
    </span>
  );
}
