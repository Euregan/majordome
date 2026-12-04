import { describe, expect, it } from "vitest";
import {
  applyDiscussion,
  proposalFromClaude,
  proposalStarted,
  toProposal,
} from "../proposal";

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

describe("applyDiscussion", () => {
  const setup = () => {
    const reply = (threadId: string | null, body: string, outcome: string) => ({
      threadId,
      context: "Rename this",
      body,
      resolve: false,
      outcome,
    });
    const proposal = toProposal({
      summary: "Renamed the helper",
      commitMessage: "Rename the helper",
      replies: [
        reply("PRRT_1", "Done", "FIXED"),
        reply("PRRT_2", "Edited by the user", "ANSWERED"),
        reply(null, "Thanks for the review", "ANSWERED"),
      ],
    });
    return { reply, proposal, threadIds: ["PRRT_1", "PRRT_2", "PRRT_3"] };
  };

  it("replaces the replies Claude returns, resolving dismissed threads, and leaves the others", () => {
    const { reply, proposal, threadIds } = setup();
    const { answer, proposal: discussed } = applyDiscussion(
      proposal,
      {
        answer: "You're right, I reverted it",
        replies: [reply("PRRT_1", "I'd rather keep the name", "DISMISSED")],
        commitMessage: "Add a test",
      },
      threadIds,
    );
    expect(answer).toBe("You're right, I reverted it");
    expect(discussed.commitMessage).toBe("Add a test");
    expect(discussed.replies).toEqual([
      {
        ...reply("PRRT_1", "I'd rather keep the name", "DISMISSED"),
        resolve: true,
      },
      proposal.replies[1],
      proposal.replies[2],
    ]);
  });

  it("adds a reply to a thread that had none", () => {
    const { reply, proposal, threadIds } = setup();
    expect(
      applyDiscussion(
        proposal,
        {
          answer: "Replied",
          replies: [reply("PRRT_3", "Because", "ANSWERED")],
          commitMessage: null,
        },
        threadIds,
      ).proposal.replies.map((r) => r.threadId),
    ).toEqual(["PRRT_1", "PRRT_2", null, "PRRT_3"]);
  });

  it("drops replies to threads that aren't on the PR, and to the conversation", () => {
    const { reply, proposal, threadIds } = setup();
    expect(
      applyDiscussion(
        proposal,
        {
          answer: "Replied",
          replies: [
            reply("PRRT_9", "Lost", "ANSWERED"),
            reply(null, "Also lost", "ANSWERED"),
          ],
          commitMessage: null,
        },
        threadIds,
      ).proposal,
    ).toEqual(proposal);
  });

  it("keeps the replies and the commit message when Claude returns none", () => {
    const { proposal, threadIds } = setup();
    expect(
      applyDiscussion(
        proposal,
        {
          answer: "It's tested in the e2e suite",
          replies: [],
          commitMessage: null,
        },
        threadIds,
      ).proposal,
    ).toEqual(proposal);
  });
});
