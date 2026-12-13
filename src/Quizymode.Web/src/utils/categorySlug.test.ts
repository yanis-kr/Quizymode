import { describe, expect, it } from "vitest";
import { keywordLabel, keywordDisplayName } from "./categorySlug";

describe("keywordDisplayName spellings (#1078)", () => {
  it.each([
    ["ibm", "IBM"],
    ["openai", "OpenAI"],
    ["genai-fundamentals", "GenAI Fundamentals"],
  ])("AC 3.0.67 shows %s as %s", (keyword, expected) => {
    expect(keywordDisplayName(keyword)).toBe(expected);
  });
});

describe("keywordLabel (AC 3.4.18)", () => {
  it("formats lower-case names and keeps stored capitals", () => {
    expect(keywordLabel("famous-quotes")).toBe("Famous Quotes");
    expect(keywordLabel("saa-c03")).toBe("SAA-C03");
    expect(keywordLabel("ibm")).toBe("IBM");
    expect(keywordLabel("IELTS")).toBe("IELTS");
    expect(keywordLabel("Other")).toBe("Others");
  });
});
