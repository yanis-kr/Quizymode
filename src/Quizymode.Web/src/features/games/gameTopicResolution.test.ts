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
