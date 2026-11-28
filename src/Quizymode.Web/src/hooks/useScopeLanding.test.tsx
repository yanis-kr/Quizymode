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
