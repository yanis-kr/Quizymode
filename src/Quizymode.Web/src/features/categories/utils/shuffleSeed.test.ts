import { describe, expect, it } from "vitest";
import { generateShuffleSeed, isValidShuffleSeed } from "./shuffleSeed";

describe("shuffle seed (#996)", () => {
  it("AC 3.5.23 generates seeds that match the API rule and differ between calls", () => {
    const seeds = Array.from({ length: 50 }, () => generateShuffleSeed());
    for (const seed of seeds) {
      expect(seed).toMatch(/^[A-Za-z0-9]{6,32}$/);
      expect(isValidShuffleSeed(seed)).toBe(true);
    }
    expect(new Set(seeds).size).toBe(seeds.length);
  });

  it.each([
    ["abc123", true],
    ["A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6", true],
    ["", false],
    ["abc12", false],
    ["A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6q", false],
    ["abc-123", false],
    ["abc 123", false],
  ])("AC 3.5.23 validates %j as %s", (value, valid) => {
    expect(isValidShuffleSeed(value)).toBe(valid);
  });

  it("AC 3.5.23 treats a missing value as invalid", () => {
    expect(isValidShuffleSeed(null)).toBe(false);
    expect(isValidShuffleSeed(undefined)).toBe(false);
  });
});
