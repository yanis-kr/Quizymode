import { describe, expect, it } from "vitest";
import { keywordDisplayName } from "./categorySlug";

describe("keywordDisplayName spellings (#1078)", () => {
  it.each([
    ["ibm", "IBM"],
    ["openai", "OpenAI"],
    ["genai-fundamentals", "GenAI Fundamentals"],
  ])("AC 3.0.67 shows %s as %s", (keyword, expected) => {
    expect(keywordDisplayName(keyword)).toBe(expected);
  });
});
