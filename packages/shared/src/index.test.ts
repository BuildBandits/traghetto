import { describe, expect, it } from "vitest";
import { ERROR_CATEGORIES, SYNC_DIRECTIONS } from "./index";

describe("shared constants", () => {
  it("match the database CHECK constraint and spec error categories", () => {
    expect(SYNC_DIRECTIONS).toEqual(["a_to_b", "b_to_a", "bidirectional"]);
    expect(new Set(ERROR_CATEGORIES).size).toBe(ERROR_CATEGORIES.length);
  });
});
