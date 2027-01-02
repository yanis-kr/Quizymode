import { describe, expect, it } from "vitest";
import { promotedScopeDescription, promotedScopePage, takeStaticHeadDefaults } from "./promotedScopes";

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

describe("takeStaticHeadDefaults (#723)", () => {
  const headOf = (html: string) => {
    const head = document.createElement("head");
    head.innerHTML = html;
    return head;
  };

  it("AC5 removes the static page tags and returns the index.html values they replaced", () => {
    const head = headOf(
      '<title data-rh="true" data-default="Quizymode &amp; more">Exam</title>' +
        '<meta name="description" content="Exam text" data-rh="true" data-default="App text">' +
        '<meta property="og:title" content="Exam" data-rh="true" data-default="App title">' +
        '<link rel="canonical" href="https://www.quizymode.com/x" data-rh="true">' +
        '<meta name="author" content="Quizymode">',
    );

    expect(takeStaticHeadDefaults(head)).toEqual({
      title: "Quizymode & more",
      meta: [
        { name: "description", content: "App text" },
        { property: "og:title", content: "App title" },
      ],
    });
    expect(head.innerHTML).toBe('<meta name="author" content="Quizymode">');
  });

  it("AC 5.2.72 takes the marked index.html tags with their own content, so the head never holds two titles or descriptions", () => {
    const head = headOf('<title>Quizymode</title><meta name="description" content="App text" data-rh="true">');
    expect(takeStaticHeadDefaults(head)).toEqual({
      title: "Quizymode",
      meta: [{ name: "description", content: "App text" }],
    });
    expect(head.innerHTML).toBe("");
  });

  it("leaves every other page alone", () => {
    const head = headOf('<title>Quizymode</title><meta name="description" content="App text">');
    const before = head.innerHTML;
    expect(takeStaticHeadDefaults(head)).toBeNull();
    expect(head.innerHTML).toBe(before);
  });
});
