import { describe, expect, it } from "vitest";
import { changedSince, fingerprint } from "../fingerprint";

describe("changedSince", () => {
  it("sees a change only when the fingerprinted state differs", () => {
    expect(
      changedSince(fingerprint({ head: "abc" }), fingerprint({ head: "abc" })),
    ).toBe(false);
    expect(
      changedSince(fingerprint({ head: "abc" }), fingerprint({ head: "def" })),
    ).toBe(true);
  });

  it("treats a never-fingerprinted item as changed", () => {
    expect(changedSince(null, fingerprint({ head: "abc" }))).toBe(true);
  });

  it("doesn't mistake a fingerprint from an older format for new activity", () => {
    expect(changedSince("5922b3083a2c1256", fingerprint({ head: "abc" }))).toBe(
      false,
    );
  });
});
