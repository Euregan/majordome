import { describe, expect, it } from "vitest";
import { proposalStarted } from "../proposal";

describe("proposalStarted", () => {
  it("is untouched while the worktree is as Claude left it and nothing was edited", () => {
    expect(proposalStarted({ edited: false, worktreeHash: "h1" }, "h1")).toBe(
      false,
    );
  });

  it("is started once the proposal is edited or the worktree changed", () => {
    expect(proposalStarted({ edited: true, worktreeHash: "h1" }, "h1")).toBe(
      true,
    );
    expect(proposalStarted({ edited: false, worktreeHash: "h1" }, "h2")).toBe(
      true,
    );
  });

  it("counts a proposal stored before any of this was recorded as untouched", () => {
    expect(proposalStarted({ edited: false, worktreeHash: null }, "h2")).toBe(
      false,
    );
  });
});
