import { beforeEach, describe, expect, it, vi } from "vitest";
import { starterApi } from "@/api/starter";
import { saveStarterCompletion } from "./saveStarterCompletion";

vi.mock("@/api/starter", () => ({ starterApi: { complete: vi.fn() } }));

const request = { date: "2026-12-15", correct: 3, total: 5, skipped: 0 };
const complete = vi.mocked(starterApi.complete);

describe("saveStarterCompletion (#1111)", () => {
  beforeEach(() => {
    complete.mockReset();
  });

  it("AC5 retries a transient failure and reports success", async () => {
    complete.mockRejectedValueOnce({ response: { status: 503 } }).mockResolvedValue({ created: true, streak: 1 });
    await expect(saveStarterCompletion(request, [0, 0])).resolves.toBe(true);
    expect(complete).toHaveBeenCalledTimes(2);
  });

  it("AC5 gives up after the last retry without throwing", async () => {
    complete.mockRejectedValue(new Error("network"));
    await expect(saveStarterCompletion(request, [0, 0])).resolves.toBe(false);
    expect(complete).toHaveBeenCalledTimes(3);
  });

  it.each([400, 404])("AC12 does not retry a final %s", async (status) => {
    complete.mockRejectedValue({ response: { status } });
    await expect(saveStarterCompletion(request, [0, 0])).resolves.toBe(false);
    expect(complete).toHaveBeenCalledTimes(1);
  });
});
