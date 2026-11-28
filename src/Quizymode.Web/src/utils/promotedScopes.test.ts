import { describe, expect, it } from "vitest";
import { promotedScopeDescription, promotedScopePage } from "./promotedScopes";

describe("promotedScopeDescription (#714)", () => {
  it("returns the one-sentence description for SAA-C03", () => {
    expect(promotedScopeDescription("exams/aws/saa-c03")).toBe(
      "Practice questions for the AWS Certified Solutions Architect Associate exam (SAA-C03).",
    );
  });

  it("returns null for a scope that is not promoted, including inherited object keys", () => {
    expect(promotedScopeDescription("exams/aws")).toBeNull();
    expect(promotedScopeDescription("constructor")).toBeNull();
  });
});

describe("promotedScopePage (#723)", () => {
  it.each([
    ["exams/aws/aif-c01", "AWS AI Practitioner (AIF-C01)", "AIF-C01"],
    ["exams/anthropic/ccar-f", "Anthropic Claude Architect (CCAR-F)", "CCAR-F"],
  ])("AC8 returns the data-file heading, title and description for %s", (scope, h1, code) => {
    const page = promotedScopePage(scope);
    expect(page?.h1).toBe(h1);
    expect(page?.title).toBe(`${h1} practice questions, free, no signup | Quizymode`);
    expect(page?.description).toContain(`(${code})`);
    expect(promotedScopeDescription(scope)).toBe(page?.description);
  });

  it("AC8 returns null for SAA-C03, other scopes and inherited object keys", () => {
    expect(promotedScopePage("exams/aws/saa-c03")).toBeNull();
    expect(promotedScopePage("exams/aws")).toBeNull();
    expect(promotedScopePage("constructor")).toBeNull();
  });
});
