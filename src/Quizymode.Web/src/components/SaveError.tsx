import { getBlockedContent, getServerErrorMessage } from "@/utils/apiError";
import BlockedContentList from "./BlockedContentList";

interface SaveErrorProps {
  /** The failed save's error; nothing renders while it is null. A mutation clears it on the next attempt. */
  error: unknown;
  /** Shown when the server sent no message. */
  fallback: string;
  className?: string;
}

/** Inline message under a control whose save was refused or failed. */
const SaveError = ({ error, fallback, className = "mt-2 text-sm text-red-600" }: SaveErrorProps) => {
  if (!error) return null;

  // A refusal for blocked language names the questions to fix.
  const blockedQuestions = getBlockedContent(error).filter((entry) => entry.itemId);
  if (blockedQuestions.length > 0) {
    return (
      <div role="alert" className={`${className} break-words`}>
        <p>{getServerErrorMessage(error, fallback)}</p>
        <BlockedContentList entries={blockedQuestions} />
      </div>
    );
  }

  return (
    <p role="alert" className={`${className} break-words`}>
      {getServerErrorMessage(error, fallback)}
    </p>
  );
};

export default SaveError;
