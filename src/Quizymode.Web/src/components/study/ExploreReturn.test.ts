import { afterEach, expect, it, vi } from "vitest";
import { canReturnToExploreVisit, forgetExploreVisit, rememberExploreVisit, restoredExploreVisit } from "./ExploreReturn";

afterEach(() => { forgetExploreVisit("origin"); vi.restoreAllMocks(); });

it("AC 3.6.53 restores only the matching source entry and details excursion", () => {
  const history = vi.spyOn(window.history, "state", "get").mockReturnValue({ idx: 4 });
  rememberExploreVisit({
    key: "origin", url: "/explore/science/item/a?keywords=space", detailItemId: "a",
    items: [], currentIndex: 1, category: "science",
    run: { scopeKey: "science", nonce: 2, roundKey: 1, order: ["b", "a"], grades: {}, loopIds: null, isFinished: false },
    telemetry: { scopeKey: "science", runId: "same-run" }, enqueuedIds: ["b"],
  });
  const url = "/explore/science/item/a?keywords=space";
  history.mockReturnValue({ idx: 5 });
  expect(canReturnToExploreVisit({ exploreReturnKey: "origin" }, url, "a")).toBe(true);
  expect(canReturnToExploreVisit(null, url, "a")).toBe(false);
  expect(canReturnToExploreVisit({ exploreReturnKey: "unrelated" }, url, "a")).toBe(false);
  expect(canReturnToExploreVisit({ exploreReturnKey: "origin" }, "/explore/science/item/a", "a")).toBe(false);
  expect(canReturnToExploreVisit({ exploreReturnKey: "origin" }, url, "b")).toBe(false);
  history.mockReturnValue({ idx: 6 });
  expect(canReturnToExploreVisit({ exploreReturnKey: "origin" }, url, "a")).toBe(false);
  expect(restoredExploreVisit("unrelated", url)).toBeUndefined();
  expect(restoredExploreVisit("origin", url)?.run.nonce).toBe(2);
  expect(restoredExploreVisit("origin", url)?.telemetry?.runId).toBe("same-run");
  forgetExploreVisit("origin");
  expect(restoredExploreVisit("origin", url)).toBeUndefined();
});
