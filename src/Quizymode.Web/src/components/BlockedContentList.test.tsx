import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import SaveError from "./SaveError";
import { itemsApi } from "@/api/items";
import { refusal } from "@/test/refusal";

vi.mock("@/api/items", () => ({ itemsApi: { getById: vi.fn() } }));

const blockedRefusal = (blockedContent: { field: string; itemId?: string }[]) => {
  const error = refusal("Blocked language found. Edit and try again: Collection name.", 400, "Content.Blocked");
  Object.assign(error.response!.data as object, { blockedContent });
  return error;
};

function renderError(error: unknown) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <SaveError error={error} fallback="Could not save." />
    </QueryClientProvider>
  );
}

describe("SaveError for blocked content (#944)", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(itemsApi.getById).mockImplementation(async (id: string) => ({ question: `Text of ${id}` }) as never);
  });

  it("shows only the message when no question failed", () => {
    renderError(blockedRefusal([{ field: "name" }]));

    expect(screen.getByRole("alert")).toHaveTextContent("Collection name.");
    expect(screen.queryByRole("list")).toBeNull();
    expect(itemsApi.getById).not.toHaveBeenCalled();
  });

  it("lists each failing question once with its fields and an edit link in a new tab", async () => {
    renderError(
      blockedRefusal([
        { field: "name" },
        { field: "incorrectAnswers[0]", itemId: "a" },
        { field: "incorrectAnswers[1]", itemId: "a" },
        { field: "explanation", itemId: "a" },
        { field: "groupLabel", itemId: "a" },
      ])
    );

    const link = await screen.findByRole("link", { name: "Text of a" });
    expect(link).toHaveAttribute("href", "/items/a/edit");
    expect(link).toHaveAttribute("target", "_blank");
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getByRole("listitem")).toHaveTextContent("Text of a: Incorrect answers, Explanation, Group label");
  });

  it("names ten questions and counts the rest", async () => {
    renderError(blockedRefusal(Array.from({ length: 13 }, (_, i) => ({ field: "question", itemId: `q${i}` }))));

    expect(await screen.findByRole("link", { name: "Text of q9" })).toBeInTheDocument();
    expect(screen.getAllByRole("link")).toHaveLength(10);
    expect(screen.getByText("and 3 more")).toBeInTheDocument();
    expect(itemsApi.getById).toHaveBeenCalledTimes(10);
  });
});
