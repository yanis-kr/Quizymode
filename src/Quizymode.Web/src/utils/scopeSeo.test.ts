import { describe, expect, it } from "vitest";
import { scopeSeo } from "./scopeSeo";

const seo = (path: string, title: string, description: string | null = null) => {
  const [categorySlug, ...nav] = path.split("/");
  return scopeSeo({ categorySlug, nav, title, description });
};

describe("scopeSeo", () => {
  it.each([
    ["exams", "Exams", "Certification and exam practice questions, free, no signup"],
    ["exams/togaf", "Togaf", "TOGAF practice questions, free, no signup"],
    ["exams/github/gh-300", "Gh 300", "GitHub Copilot (GH-300) practice questions, free, no signup"],
    ["exams/togaf/general-togaf", "General Togaf", "General Togaf practice questions, free, no signup"],
    ["exams/anthropic/ai-fluency", "Anthropic AI Fluency: Framework and foundations", "Anthropic AI Fluency: Framework and foundations practice questions, free, no signup"],
    ["languages/french/idioms", "Idioms", "French Idioms quiz and flashcards"],
    ["languages/french/core", "Core", "French core vocabulary quiz and flashcards"],
    ["geography/flags/countries", "Guess the Flag", "Guess the Flag quiz and flashcards"],
    ["history/general", "General", "History General quiz and flashcards"],
    ["science/biology", "Biology", "Biology quiz and flashcards"],
  ])("AC 5.2.72 titles %s with the words people search for", (path, heading, expected) => {
    expect(seo(path, heading).title).toBe(expected);
  });

  it("AC 5.2.72 describes each topic by its own name and taxonomy text", () => {
    expect(seo("languages/french/idioms", "Idioms", "Expressions").description).toBe(
      "French Idioms: free quiz questions and flashcards with answers. Expressions. Free to play, no signup needed.",
    );
    expect(seo("exams/togaf", "Togaf").description).toBe(
      "Free TOGAF practice questions with answers. Free to play, no signup needed.",
    );
  });
});
