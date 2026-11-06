import { describe, expect, it } from "vitest";
import { applyEntryChange } from "./library.js";

describe("applyEntryChange", () => {
  it("files a new game under the chosen status", () => {
    expect(applyEntryChange(undefined, { status: "want" })).toEqual({
      status: "want",
      rating: null,
    });
  });

  it("files a new game as completed when it is only rated", () => {
    expect(applyEntryChange(undefined, { rating: 7 })).toEqual({ status: "completed", rating: 7 });
  });

  it("uses the chosen status over the one a rating implies", () => {
    expect(applyEntryChange(undefined, { status: "dropped", rating: 3 })).toEqual({
      status: "dropped",
      rating: 3,
    });
  });

  it("keeps the status of a game in the collection when it is rated", () => {
    expect(applyEntryChange({ status: "playing", rating: null }, { rating: 8 })).toEqual({
      status: "playing",
      rating: 8,
    });
  });

  it("keeps the rating when only the status changes", () => {
    expect(applyEntryChange({ status: "playing", rating: 8 }, { status: "dropped" })).toEqual({
      status: "dropped",
      rating: 8,
    });
  });

  it("clears the rating and leaves the status", () => {
    expect(applyEntryChange({ status: "playing", rating: 8 }, { rating: null })).toEqual({
      status: "playing",
      rating: null,
    });
  });

  it("has nothing to keep when clearing the rating of a game never added", () => {
    expect(applyEntryChange(undefined, { rating: null })).toBeUndefined();
  });
});
