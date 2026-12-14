import { describe, expect, it } from "vitest";
import { pickExploreTopics } from "./exploreTopics";
import { starterItems } from "./starterTestUtils";

describe("pickExploreTopics", () => {
  it("AC 18.3.4 gives the first three distinct category and navigation keyword pairs in run order", () => {
    const items = starterItems();
    const repeated = [items[0]!, { ...items[0]!, id: "again" }, ...items.slice(1)];

    expect(pickExploreTopics(repeated).map((topic) => topic.id)).toEqual([
      "geography/flags",
      "geography/maps",
      "humanities/quotes",
    ]);
  });

  it("AC 18.3.4 gives fewer links, and never a default, when the items have fewer topics", () => {
    const [first, second] = starterItems();

    expect(pickExploreTopics([first!, { ...second!, keywords: [] }]).map((topic) => topic.id)).toEqual(["geography/flags"]);
    expect(pickExploreTopics([])).toEqual([]);
  });
});
