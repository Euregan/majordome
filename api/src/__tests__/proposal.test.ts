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
    const proposal = toProposal({
      summary: "Renamed the helper",
      commitMessage: "Rename the helper",
      replies: [
        {
          threadId: "PRRT_1",
          context: "Rename this",
          body: "Done",
          resolve: true,
          outcome: "FIXED",
        },
        {
          threadId: "PRRT_2",
          context: "Add a test",
          body: "Edited by the user",
          resolve: false,
          outcome: "ANSWERED",
        },
      ],
    });
    return { proposal };
  };

  it("replaces the discussed thread's reply, resolving it when dismissed, and leaves the others", () => {
    const { proposal } = setup();
    const { answer, proposal: discussed } = applyDiscussion(
      proposal,
      "PRRT_1",
      {
        answer: "You're right, I reverted it",
        reply: {
          threadId: "PRRT_9",
          context: "Rename this",
          body: "I'd rather keep the name",
          resolve: false,
          outcome: "DISMISSED",
        },
        commitMessage: "Add a test",
      },
    );
    expect(answer).toBe("You're right, I reverted it");
    expect(discussed.commitMessage).toBe("Add a test");
    expect(discussed.replies).toEqual([
      {
        threadId: "PRRT_1",
        context: "Rename this",
        body: "I'd rather keep the name",
        resolve: true,
        outcome: "DISMISSED",
      },
      proposal.replies[1],
    ]);
  });

  it("adds a reply to a thread that had none", () => {
    const { proposal } = setup();
    expect(
      applyDiscussion(proposal, "PRRT_3", {
        answer: "Replied",
        reply: {
          threadId: "PRRT_3",
          context: "Why?",
          body: "Because",
          resolve: false,
          outcome: "ANSWERED",
        },
        commitMessage: null,
      }).proposal.replies.map((reply) => reply.threadId),
    ).toEqual(["PRRT_1", "PRRT_2", "PRRT_3"]);
  });

  it("keeps the reply and the commit message when Claude returns none", () => {
    const { proposal } = setup();
    expect(
      applyDiscussion(proposal, "PRRT_2", {
        answer: "It's tested in the e2e suite",
        reply: null,
        commitMessage: null,
      }).proposal,
    ).toEqual(proposal);
  });
});
