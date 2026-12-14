import { useQueries } from "@tanstack/react-query";
import { itemsApi } from "@/api/items";
import type { BlockedContent } from "@/types/api";

/** How many failing questions are listed by name; the rest are counted. */
const MAX_LISTED = 10;

const FIELD_LABELS: Record<string, string> = {
  question: "Question",
  correctAnswer: "Correct answer",
  incorrectAnswers: "Incorrect answers",
  incorrectAnswerRationale: "Why an answer is wrong",
  explanation: "Explanation",
  source: "Source",
  groupLabel: "Group label",
  questionSpeech: "Pronunciation",
  correctAnswerSpeech: "Pronunciation",
  incorrectAnswerSpeech: "Pronunciation",
  "questionImage.altText": "Question picture description",
  "questionImage.attribution": "Question picture attribution",
  "questionImage.longDescription": "Question picture long description",
  "explanationImage.altText": "Explanation picture description",
  "explanationImage.attribution": "Explanation picture attribution",
  "explanationImage.longDescription": "Explanation picture long description",
  category: "Category",
  keywords: "Additional keywords",
};

const fieldLabel = (field: string) => FIELD_LABELS[field.replace(/\[\d+\]$/, "")] ?? "Text";

/** The questions a save was refused for: each one's text, the fields to fix and a link to edit it in a new tab. */
const BlockedContentList = ({ entries }: { entries: BlockedContent[] }) => {
  const fieldsByItem = new Map<string, Set<string>>();
  for (const entry of entries) {
    if (!entry.itemId) continue;
    const fields = fieldsByItem.get(entry.itemId) ?? new Set<string>();
    fieldsByItem.set(entry.itemId, fields.add(fieldLabel(entry.field)));
  }

  const listed = [...fieldsByItem].slice(0, MAX_LISTED);
  // The question text is loaded here; the refusal itself carries only ids.
  const items = useQueries({
    queries: listed.map(([itemId]) => ({
      queryKey: ["item", itemId],
      queryFn: () => itemsApi.getById(itemId),
    })),
  });
  const more = fieldsByItem.size - listed.length;

  return (
    <ul className="mt-1 list-disc space-y-1 pl-5">
      {listed.map(([itemId, fields], index) => (
        <li key={itemId}>
          <a
            href={`/items/${itemId}/edit`}
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium underline"
          >
            {items[index]?.data?.question ?? `Question ${index + 1}`}
          </a>
          {`: ${[...fields].join(", ")}`}
        </li>
      ))}
      {more > 0 && <li>{`and ${more} more`}</li>}
    </ul>
  );
};

export default BlockedContentList;
