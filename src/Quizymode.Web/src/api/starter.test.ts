import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "./client";
import { encodeHistoryIds, starterApi } from "./starter";

const items = Array.from({ length: 5 }, (_, n) => ({
  id: `00000000-0000-4000-8000-${String(n + 1).padStart(12, "0")}`,
  question: "q",
  correctAnswer: "a",
  incorrectAnswers: ["b"],
}));

describe("starterApi", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("AC 18.3.1 encodes ids as the shared #1109 vectors", () => {
    const a = "a3f6d595-fccc-4387-979f-c053eaca7827";
    const b = "57b0b625-841b-4e47-8dd8-f6777cfaab98";
    expect(encodeHistoryIds([a])).toBe("6sp4Jw");
    expect(encodeHistoryIds([b])).toBe("fPqrmA");
    expect(encodeHistoryIds(["ffffffff-ffff-ffff-ffff-ffffffffffff"])).toBe("_____w");
    expect(encodeHistoryIds(["00000000-0000-0000-0000-000000000000"])).toBe("AAAAAA");
    expect(encodeHistoryIds(["8F9B8C14-8D30-4D94-9B20-4C7BB7F7F511"])).toBe("t_f1EQ");
    expect(encodeHistoryIds([a, b])).toBe("6sp4J3z6q5g");
    expect(encodeHistoryIds([])).toBe("");
  });

  it("keeps the newest 200 ids, 1067 characters at most", () => {
    const many = Array.from({ length: 250 }, (_, n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`);
    expect(encodeHistoryIds(many)).toHaveLength(1067);
    expect(encodeHistoryIds(many)).toBe(encodeHistoryIds(many.slice(-200)));
  });

  it("AC 18.3.1 sends seen and answered to /daily-questions, and omits empty lists", async () => {
    const get = vi.spyOn(apiClient, "get").mockResolvedValue({ data: { items } });
    await starterApi.getQuestions({ seen: [items[0]!.id], answered: [] });
    expect(get).toHaveBeenCalledTimes(1);
    const [path, config] = get.mock.calls[0]!;
    expect(path).toBe("/daily-questions");
    expect((config!.params as URLSearchParams).toString()).toBe("seen=AAAAAQ");

    get.mockClear();
    await starterApi.getQuestions({ seen: [items[0]!.id], answered: [items[1]!.id] });
    expect((get.mock.calls[0]![1]!.params as URLSearchParams).toString()).toBe("seen=AAAAAQ&answered=AAAAAg");
    get.mockClear();
    await starterApi.getQuestions();
    expect((get.mock.calls[0]![1]!.params as URLSearchParams).toString()).toBe("");
  });

  it("AC 18.3.1 falls back to /starter/questions with the full GUID list on a 404", async () => {
    const get = vi
      .spyOn(apiClient, "get")
      .mockRejectedValueOnce({ response: { status: 404 } })
      .mockResolvedValueOnce({ data: { items } });
    const result = await starterApi.getQuestions({ seen: [items[0]!.id], answered: [items[1]!.id, items[0]!.id] });

    expect(result).toHaveLength(5);
    expect(get.mock.calls[1]![0]).toBe("/starter/questions");
    expect((get.mock.calls[1]![1]!.params as URLSearchParams).get("seen")).toBe(`${items[0]!.id},${items[1]!.id}`);
  });

  it("does not fall back on other failures", async () => {
    const get = vi.spyOn(apiClient, "get").mockRejectedValue({ response: { status: 503 } });
    await expect(starterApi.getQuestions()).rejects.toBeTruthy();
    expect(get).toHaveBeenCalledTimes(1);
  });

  it("AC1 posts the completion to /daily-questions/completions and parses created and streak (#1111)", async () => {
    const post = vi.spyOn(apiClient, "post").mockResolvedValue({ data: { created: true, streak: 3 } });
    const request = { date: "2026-12-15", correct: 4, total: 5, skipped: 1 };
    await expect(starterApi.complete(request)).resolves.toEqual({ created: true, streak: 3 });
    expect(post).toHaveBeenCalledWith("/daily-questions/completions", request);
  });

  it("AC12 getStreak returns null on 404 and rethrows other failures (#1111)", async () => {
    const get = vi.spyOn(apiClient, "get");
    get.mockResolvedValueOnce({ data: { streak: 2, completedToday: true } });
    await expect(starterApi.getStreak()).resolves.toEqual({ streak: 2, completedToday: true });
    get.mockRejectedValueOnce({ response: { status: 404 } });
    await expect(starterApi.getStreak()).resolves.toBeNull();
    get.mockRejectedValueOnce({ response: { status: 500 } });
    await expect(starterApi.getStreak()).rejects.toBeDefined();
    expect(get).toHaveBeenCalledWith("/daily-questions/streak");
  });
});
