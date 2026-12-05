import type { ReactNode } from "react";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useScopeLanding, type ScopeLandingInput } from "./useScopeLanding";
import { itemsApi } from "@/api/items";
import { featuredApi } from "@/api/featured";

vi.mock("@/api/items", () => ({ itemsApi: { getAll: vi.fn() } }));
vi.mock("@/api/featured", () => ({ featuredApi: { get: vi.fn() } }));

function wrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

const base: ScopeLandingInput = {
  categoryName: "Trivia",
  categorySlug: "trivia",
  nav: ["brain-teasers"],
  categoryDescription: "Fun facts.",
  enabled: true,
};

describe("useScopeLanding (#646)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(featuredApi.get).mockResolvedValue({ sets: [], collections: [] });
    vi.mocked(itemsApi.getAll).mockResolvedValue({ items: [], totalCount: 12, page: 1, pageSize: 1, totalPages: 12 } as never);
  });

  it("starts loading, then reports the unfiltered count", async () => {
    const { result } = renderHook(() => useScopeLanding(base), { wrapper: wrapper() });
    expect(result.current.countState).toBe("loading");
    await waitFor(() => expect(result.current.countState).toBe("ready"));
    expect(result.current.count).toBe(12);
  });

  it("title falls back to the keyword display name and the category name", async () => {
    const keyword = renderHook(
      () => useScopeLanding({ ...base, keywordDescriptions: [{ name: "brain-teasers", description: "Puzzles." }] }),
      { wrapper: wrapper() }
    );
    expect(keyword.result.current.title).toBe("Brain Teasers");
    expect(keyword.result.current.description).toBe("Puzzles.");

    const root = renderHook(() => useScopeLanding({ ...base, nav: [] }), { wrapper: wrapper() });
    expect(root.result.current.title).toBe("Trivia");
    expect(root.result.current.description).toBe("Fun facts.");
  });

  it("identifies the AI Fluency learning course on its exact topic path", () => {
    const description = "Practice for the Anthropic AI Fluency learning course and its foundational skills.";
    const input: ScopeLandingInput = {
      categoryName: "Exams",
      categorySlug: "exams",
      nav: ["anthropic", "ai-fluency"],
      keywordDescriptions: [
        { name: "anthropic", description: "Claude certs" },
        { name: "ai-fluency", description },
      ],
      enabled: true,
    };
    const { result, rerender } = renderHook((scope) => useScopeLanding(scope), {
      initialProps: input,
      wrapper: wrapper(),
    });

    expect(result.current.title).toBe("Anthropic AI Fluency: Framework and foundations");
    expect(result.current.description).toBe(description);
    expect(result.current.seoTitle).toBeUndefined();

    rerender({ ...input, nav: ["anthropic", "ccar-f"], keywordDescriptions: undefined });
    expect(result.current.title).toBe("Anthropic Claude Architect (CCAR-F)");
  });

  it("identifies OpenAI Academy AI Foundations on its exact course topic path (#987)", () => {
    const description = "Practice for the OpenAI Academy AI Foundations course assessment and workplace ChatGPT skills.";
    const input: ScopeLandingInput = {
      categoryName: "Exams",
      categorySlug: "exams",
      nav: ["openai", "ai-foundations"],
      keywordDescriptions: [
        { name: "openai", description: "OpenAI Academy learning courses" },
        { name: "ai-foundations", description },
      ],
      enabled: true,
    };
    const { result, rerender } = renderHook((scope) => useScopeLanding(scope), {
      initialProps: input,
      wrapper: wrapper(),
    });

    expect(result.current.title).toBe("OpenAI Academy AI Foundations");
    expect(result.current.description).toBe(description);
    expect(result.current.seoTitle).toBeUndefined();

    rerender({ ...input, nav: ["openai", "other-course"], keywordDescriptions: undefined });
    expect(result.current.title).toBe("Other Course");
  });

  it("identifies Google Cloud Beginner: Introduction to Generative AI on its exact course topic path (#988)", () => {
    const description = "Practice for the Google Cloud Beginner Introduction to Generative AI learning path.";
    const input: ScopeLandingInput = {
      categoryName: "Exams",
      categorySlug: "exams",
      nav: ["gcp", "genai-fundamentals"],
      keywordDescriptions: [
        { name: "gcp", description: "Google certs" },
        { name: "genai-fundamentals", description },
      ],
      enabled: true,
    };
    const { result, rerender } = renderHook((scope) => useScopeLanding(scope), {
      initialProps: input,
      wrapper: wrapper(),
    });

    expect(result.current.title).toBe("Google Cloud Beginner: Introduction to Generative AI");
    expect(result.current.description).toBe(description);
    expect(result.current.seoTitle).toBeUndefined();

    rerender({ ...input, nav: ["gcp", "other-course"], keywordDescriptions: undefined });
    expect(result.current.title).toBe("Other Course");
  });

  it("identifies IBM SkillsBuild Artificial Intelligence Fundamentals on its exact course topic path (#989)", () => {
    const description = "Practice for the IBM SkillsBuild Artificial Intelligence Fundamentals learning credential and its foundational AI skills.";
    const input: ScopeLandingInput = {
      categoryName: "Exams",
      categorySlug: "exams",
      nav: ["ibm", "ai-fundamentals"],
      keywordDescriptions: [
        { name: "ibm", description: "IBM SkillsBuild learning credentials" },
        { name: "ai-fundamentals", description },
      ],
      enabled: true,
    };
    const { result, rerender } = renderHook((scope) => useScopeLanding(scope), {
      initialProps: input,
      wrapper: wrapper(),
    });

    expect(result.current.title).toBe("IBM SkillsBuild Artificial Intelligence Fundamentals");
    expect(result.current.description).toBe(description);
    expect(result.current.seoTitle).toBeUndefined();

    rerender({ ...input, nav: ["ibm", "other-course"], keywordDescriptions: undefined });
    expect(result.current.title).toBe("Other Course");
  });

  it("reports a count error without throwing and fetches nothing when disabled", async () => {
    vi.mocked(itemsApi.getAll).mockRejectedValue(new Error("boom"));
    const failed = renderHook(() => useScopeLanding(base), { wrapper: wrapper() });
    await waitFor(() => expect(failed.result.current.countState).toBe("error"));

    vi.clearAllMocks();
    renderHook(() => useScopeLanding({ ...base, enabled: false }), { wrapper: wrapper() });
    expect(itemsApi.getAll).not.toHaveBeenCalled();
    expect(featuredApi.get).not.toHaveBeenCalled();
  });
});

describe("useScopeLanding promoted scopes (#723)", () => {
  const featured = (displayName: string, navKeyword2: string) => ({
    sets: [
      {
        id: "f1",
        displayName,
        categorySlug: "exams",
        navKeyword1: "aws",
        navKeyword2,
        itemCount: 50,
        lastModifiedAt: null,
        sortOrder: 1,
      },
    ],
    collections: [],
  });
  const exam = (navKeyword2: string): ScopeLandingInput => ({
    categoryName: "Exams",
    categorySlug: "exams",
    nav: ["aws", navKeyword2],
    keywordDescriptions: [
      { name: "aws", description: "AWS certs" },
      { name: navKeyword2, description: "Taxonomy text" },
    ],
    enabled: true,
  });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(itemsApi.getAll).mockResolvedValue({ items: [], totalCount: 50, page: 1, pageSize: 1, totalPages: 50 } as never);
  });

  it("AC8 the data-file heading wins over a Featured set name and sets the SEO title and description", async () => {
    vi.mocked(featuredApi.get).mockResolvedValue(featured("Featured AI set", "aif-c01"));
    const { result } = renderHook(() => useScopeLanding(exam("aif-c01")), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.countState).toBe("ready"));
    await waitFor(() => expect(featuredApi.get).toHaveBeenCalled());

    expect(result.current.title).toBe("AWS AI Practitioner (AIF-C01)");
    expect(result.current.seoTitle).toBe("AWS AI Practitioner (AIF-C01) practice questions, free, no signup | Quizymode");
    expect(result.current.seoDescription).toBe(
      "Free practice questions for the AWS AI Practitioner exam (AIF-C01), with answers, explanations and sources.",
    );
    expect(result.current.description).toBe(result.current.seoDescription);
  });

  it("AC8 SAA-C03 keeps the Featured name and its own description, with no SEO override", async () => {
    vi.mocked(featuredApi.get).mockResolvedValue(featured("AWS SAA-C03", "saa-c03"));
    const { result } = renderHook(() => useScopeLanding(exam("saa-c03")), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.title).toBe("AWS SAA-C03"));

    expect(result.current.description).toBe(
      "Practice questions for the AWS Certified Solutions Architect Associate exam (SAA-C03).",
    );
    expect(result.current.seoTitle).toBeUndefined();
    expect(result.current.seoDescription).toBeUndefined();
  });
});
