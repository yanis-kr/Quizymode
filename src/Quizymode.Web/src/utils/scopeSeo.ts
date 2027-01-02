import { categoryDisplayName, keywordDisplayName } from "@/utils/categorySlug";

export interface ScopeSeoInput {
  categorySlug: string;
  /** Navigation (path) keywords: 0 to 2. */
  nav: string[];
  /** The landing heading; a Featured set or course name is kept as is. */
  title: string;
  /** The landing description. */
  description: string | null;
}

/** Names people search for, where the keyword alone reads badly in a search result. Keys are scope paths. */
const SEARCH_NAMES: ReadonlyMap<string, string> = new Map([
  ["exams", "Certification and exam"],
  ["exams/aws/saa-c03", "AWS Solutions Architect Associate (SAA-C03)"],
  ["exams/aws/mla-c02", "AWS Machine Learning Engineer (MLA-C02)"],
  ["exams/azure/ai-103", "Azure AI-103"],
  ["exams/gcp", "Google Cloud"],
  ["exams/gcp/genai-leader", "Google Cloud Generative AI Leader"],
  ["exams/github", "GitHub"],
  ["exams/github/gh-300", "GitHub Copilot (GH-300)"],
  ["exams/comptia", "CompTIA"],
  ["exams/togaf", "TOGAF"],
  ["exams/togaf/ea-foundation", "TOGAF EA Foundation"],
  ["exams/togaf/ea-practitioner", "TOGAF EA Practitioner"],
  ["exams/act", "ACT"],
  ["exams/sat", "SAT"],
  ["exams/ap", "AP"],
  ["exams/gre", "GRE"],
]);

/** Topic names that say nothing without the name above them. */
const GENERIC_TOPICS = new Set(["general", "mixed", "other"]);
/** A taxonomy text at least this long is a sentence that can stand on its own. */
const MIN_STANDALONE_DESCRIPTION = 50;

const sameText = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

function searchName({ categorySlug, nav, title }: ScopeSeoInput): string {
  const known = SEARCH_NAMES.get([categorySlug, ...nav].join("/"));
  if (known) return known;

  const leaf = nav[nav.length - 1];
  // A heading that is not just the keyword is a chosen name (Featured set, course).
  if (!leaf || !sameText(title, keywordDisplayName(leaf))) return title;

  const category = categoryDisplayName(categorySlug);
  if (nav.length === 1) return GENERIC_TOPICS.has(leaf.toLowerCase()) ? `${category} ${title}` : title;

  const parent = SEARCH_NAMES.get(`${categorySlug}/${nav[0]}`) ?? keywordDisplayName(nav[0]);
  // "core" holds the essential words of a language.
  if (categorySlug === "languages" && leaf === "core") return `${parent} core vocabulary`;
  return leaf.toLowerCase().split("-").includes(nav[0].toLowerCase()) ? title : `${parent} ${title}`;
}

/** Tab title and meta description of a category scope without a static page (AC 5.2.72). */
export function scopeSeo(input: ScopeSeoInput): { title: string; description: string } {
  const name = searchName(input);
  const isExam = input.categorySlug === "exams";
  const text = input.description?.trim() ?? "";
  const sentence = text && !/[.!?]$/.test(text) ? `${text}.` : text;
  const intro = isExam
    ? `Free ${name} practice questions with answers.`
    : `${name}: free quiz questions and flashcards with answers.`;

  return {
    title: isExam ? `${name} practice questions, free, no signup` : `${name} quiz and flashcards`,
    description: [text.length >= MIN_STANDALONE_DESCRIPTION ? "" : intro, sentence, "Free to play, no signup needed."]
      .filter(Boolean)
      .join(" "),
  };
}
