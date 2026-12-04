import { describe, expect, it } from "vitest";
import { proposalFromClaude, proposalStarted } from "../proposal";

describe("proposalFromClaude", () => {
  const setup = () => {
    const reply = (
      threadId: string | null,
      outcome: string,
      resolve: boolean,
    ) => ({
      threadId,
      context: "Rename this",
      body: "I'd rather keep it",
      resolve,
      outcome,
    });
    return { reply };
  };

  it("resolves a review thread whose feedback is dismissed", () => {
    const { reply } = setup();
    expect(
      proposalFromClaude({ replies: [reply("PRRT_1", "DISMISSED", false)] })
        .replies,
    ).toEqual([
      expect.objectContaining({ outcome: "DISMISSED", resolve: true }),
    ]);
  });

  it("leaves Claude's choice for the other outcomes and for conversation replies, which have no thread", () => {
    const { reply } = setup();
    expect(
      proposalFromClaude({
        replies: [
          reply("PRRT_1", "FIXED", true),
          reply("PRRT_2", "ANSWERED", false),
          reply(null, "DISMISSED", false),
        ],
      }).replies.map(({ outcome, resolve }) => ({ outcome, resolve })),
    ).toEqual([
      { outcome: "FIXED", resolve: true },
      { outcome: "ANSWERED", resolve: false },
      { outcome: "DISMISSED", resolve: false },
    ]);
  });

  it("has no outcome for a reply that doesn't say", () => {
    const { reply } = setup();
    expect(
      proposalFromClaude({ replies: [reply("PRRT_1", "WONTFIX", false)] })
        .replies[0].outcome,
    ).toBeNull();
  });
});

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
