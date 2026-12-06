import { describe, expect, it } from "vitest";
import { applyStartupCollection, resolveGameTopics } from "./gameTopicResolution";
import { buildGamePath, gameContextId, gameScopeKey } from "./gameScope";

describe("game topic precedence and identity", () => {
  it("honors explicit scopes before All topics and preferences", () => {
    expect(resolveGameTopics(true, true, "error", ["history"])).toEqual({ mode: "explicit" });
    expect(resolveGameTopics(false, true, "loading", ["history"])).toEqual({ mode: "all" });
  });
  it("waits and reports errors without falling back to all topics", () => {
    expect(resolveGameTopics(false, false, "loading", [])).toEqual({ mode: "loading" });
    expect(resolveGameTopics(false, false, "error", [])).toEqual({ mode: "error" });
  });
  it("AC 3.20.29 plays all topics by default when the load succeeded with no usable topic", () => {
    expect(resolveGameTopics(false, false, "ready", [])).toEqual({ mode: "all", byDefault: true });
    expect(resolveGameTopics(false, false, "ready", ["not a topic path"])).toEqual({ mode: "all", byDefault: true });
    expect(resolveGameTopics(false, true, "ready", [])).toEqual({ mode: "all" });
  });
  it("preserves every saved refinement and canonicalizes only the record key order", () => {
    expect(resolveGameTopics(false, false, "ready", ["languages/french/core", "science"])).toEqual({ mode: "topics", topics: ["languages/french/core", "science"] });
    const first = gameScopeKey({ kind: "topics", topics: ["science", "languages/french/core"] });
    expect(first).toBe("topics:languages/french/core,science");
    expect(first).toBe(gameScopeKey({ kind: "topics", topics: ["languages/french/core", "science"] }));
    expect(first).not.toBe(gameScopeKey({ kind: "topics", topics: ["languages/german/core", "science"] }));
    expect(first).not.toBe(gameScopeKey({ kind: "global", filterKeywords: [] }));
  });
  it("attributes L1 only when every topic has the same unambiguous category/L1", () => {
    expect(gameContextId("survival", { kind: "topics", topics: ["languages/french/core", "languages/french/travel"] })).toBe("survival:category:languages:french");
    expect(gameContextId("survival", { kind: "topics", topics: ["languages/french", "history"] })).toBe("survival:topics");
  });
});

describe("games startup collection (#1013)", () => {
  const ready = { status: "ready", collectionId: "c-1", name: "Starter" } as const;

  it("replaces only the default visit with the startup collection", () => {
    expect(applyStartupCollection({ mode: "all", byDefault: true }, ready)).toEqual({ mode: "startup", collectionId: "c-1", name: "Starter" });
  });

  it("ignores the startup collection for saved topics, an explicit scope or ?all=1", () => {
    expect(applyStartupCollection({ mode: "topics", topics: ["science"] }, ready)).toEqual({ mode: "topics", topics: ["science"] });
    expect(applyStartupCollection({ mode: "explicit" }, ready)).toEqual({ mode: "explicit" });
    expect(applyStartupCollection({ mode: "all" }, ready)).toEqual({ mode: "all" });
    expect(applyStartupCollection({ mode: "loading" }, ready)).toEqual({ mode: "loading" });
  });

  it("waits while the lookup is pending and falls back to all topics when it is unusable", () => {
    expect(applyStartupCollection({ mode: "all", byDefault: true }, { status: "pending" })).toEqual({ mode: "startupLoading" });
    expect(applyStartupCollection({ mode: "all", byDefault: true }, { status: "none" })).toEqual({ mode: "all", byDefault: true });
  });

  it("keys bests as collection:{id} and keeps the default /games URLs", () => {
    const scope = { kind: "startup", collectionId: "c-1", collectionName: "Starter", search: "" } as const;
    expect(gameScopeKey(scope)).toBe("collection:c-1");
    expect(gameScopeKey(scope)).not.toBe(gameScopeKey({ kind: "global", filterKeywords: [] }));
    expect(buildGamePath(scope)).toBe("/games");
    expect(buildGamePath(scope, "survival")).toBe("/games/survival");
    expect(gameContextId("survival", scope)).toBe("survival:collection:c-1");
  });
});

describe("saved topics plus favorite collections (#1018)", () => {
  const ready = { status: "ready", collectionIds: ["C-2", "c-1"] } as const;
  const startup = { status: "ready", collectionId: "s-1", name: "Starter" } as const;

  it("resolves saved topics and favorite collections as one union", () => {
    expect(resolveGameTopics(false, false, "ready", ["science", "history"], ready)).toEqual({
      mode: "favorites",
      topics: ["science", "history"],
      collectionIds: ["c-2", "c-1"],
    });
    expect(resolveGameTopics(false, false, "ready", [], ready)).toEqual({ mode: "favorites", topics: [], collectionIds: ["c-2", "c-1"] });
    expect(resolveGameTopics(false, false, "ready", ["science"], { status: "ready", collectionIds: [] })).toEqual({ mode: "topics", topics: ["science"] });
  });

  it("an explicit scope or ?all=1 ignores saved topics and favorite collections", () => {
    expect(resolveGameTopics(true, false, "ready", ["science"], ready)).toEqual({ mode: "explicit" });
    expect(resolveGameTopics(false, true, "ready", ["science"], ready)).toEqual({ mode: "all" });
    expect(resolveGameTopics(false, true, "ready", [], { status: "loading", collectionIds: [] })).toEqual({ mode: "all" });
  });

  it("waits for favorites and never broadens when they fail to load", () => {
    expect(resolveGameTopics(false, false, "ready", ["science"], { status: "loading", collectionIds: [] })).toEqual({ mode: "loading" });
    expect(resolveGameTopics(false, false, "ready", [], { status: "error", collectionIds: [] })).toEqual({ mode: "error" });
  });

  it("never uses the startup collection when any topic or favorite collection is saved", () => {
    const onlyCollection = resolveGameTopics(false, false, "ready", [], ready);
    expect(applyStartupCollection(onlyCollection, startup)).toEqual(onlyCollection);
    expect(applyStartupCollection(onlyCollection, { status: "pending" })).toEqual(onlyCollection);
  });

  it("keys bests as favorites:<sorted topics>|<sorted collection ids>, never collection:{id}", () => {
    const key = gameScopeKey({ kind: "favorites", topics: ["science", "history"], collectionIds: ["c-2", "C-1"] });
    expect(key).toBe("favorites:history,science|c-1,c-2");
    expect(key).toBe(gameScopeKey({ kind: "favorites", topics: ["history", "science"], collectionIds: ["c-1", "c-2"] }));
    const onlyCollection = gameScopeKey({ kind: "favorites", topics: [], collectionIds: ["c-1"] });
    expect(onlyCollection).toBe("favorites:|c-1");
    expect(onlyCollection).not.toBe(gameScopeKey({ kind: "collection", collectionId: "c-1" }));
    expect(gameScopeKey({ kind: "topics", topics: ["science", "history"] })).toBe("topics:history,science");
    expect(buildGamePath({ kind: "favorites", topics: [], collectionIds: ["c-1"], search: "" }, "survival")).toBe("/games/survival");
    expect(gameContextId("survival", { kind: "favorites", topics: ["science"], collectionIds: ["c-1"] })).toBe("survival:favorites");
  });
});
