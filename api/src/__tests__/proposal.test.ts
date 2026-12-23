import { describe, expect, it } from "vitest";
import {
  applyDiscussion,
  applyReviewDiscussion,
  ownComments,
  postedComments,
  proposalFromClaude,
  proposalStarted,
  ruleProposals,
  toProposal,
  unescapeOutput,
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
      guidelineIds: [],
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
          conversationReplies: null,
          commitMessage: null,
        },
        threadIds,
      ).proposal,
    ).toEqual(proposal);
  });

  it("replaces every reply in the conversation with the ones Claude returns", () => {
    const { reply, proposal, threadIds } = setup();
    expect(
      applyDiscussion(
        proposal,
        {
          answer: "Answered both",
          replies: [],
          conversationReplies: [
            {
              context: "Why now?",
              body: "Because of the outage",
              outcome: "ANSWERED",
              guidelineIds: [],
            },
            {
              context: "Add docs",
              body: "Done",
              outcome: "FIXED",
              guidelineIds: [],
            },
          ],
          commitMessage: null,
        },
        threadIds,
      ).proposal.replies,
    ).toEqual([
      proposal.replies[0],
      proposal.replies[1],
      {
        ...reply(null, "Because of the outage", "ANSWERED"),
        context: "Why now?",
      },
      { ...reply(null, "Done", "FIXED"), context: "Add docs" },
    ]);
  });

  it("posts no reply in the conversation when Claude returns none for it", () => {
    const { proposal, threadIds } = setup();
    expect(
      applyDiscussion(
        proposal,
        {
          answer: "Fine, no reply",
          replies: [],
          conversationReplies: [],
          commitMessage: null,
        },
        threadIds,
      ).proposal.replies,
    ).toEqual([proposal.replies[0], proposal.replies[1]]);
  });
});

describe("applyReviewDiscussion", () => {
  const setup = () => {
    const comment = (id: string, body: string) => ({
      id,
      path: "src/user.ts",
      line: 12,
      body,
      removed: false,
      mine: false,
      deleted: false,
      guidelineIds: [],
    });
    const proposal = toProposal({
      reviewEvent: "REQUEST_CHANGES",
      reviewBody: "Two things",
      reviewComments: [comment("a", "Rename this"), comment("b", "Add a test")],
    });
    return { comment, proposal };
  };

  it("replaces the comments Claude changed and keeps the others, the verdict and the top-level comment", () => {
    const { comment, proposal } = setup();
    const { answer, proposal: discussed } = applyReviewDiscussion(proposal, {
      answer: "Reworded",
      reviewComments: [comment("a", "Rename it to `owner`")],
      reviewEvent: null,
      reviewBody: null,
    });
    expect(answer).toBe("Reworded");
    expect(discussed).toEqual({
      ...proposal,
      reviewComments: [
        comment("a", "Rename it to `owner`"),
        proposal.reviewComments[1],
      ],
    });
  });

  it("keeps a comment Claude drops as removed, so the user can bring it back", () => {
    const { comment, proposal } = setup();
    expect(
      applyReviewDiscussion(proposal, {
        answer: "Dropped",
        reviewComments: [comment("b", "")],
        reviewEvent: "APPROVE",
        reviewBody: "One thing",
      }).proposal,
    ).toEqual({
      ...proposal,
      reviewEvent: "APPROVE",
      reviewBody: "One thing",
      reviewComments: [
        proposal.reviewComments[0],
        { ...proposal.reviewComments[1], removed: true },
      ],
    });
  });

  it("adds a new comment under an id of its own", () => {
    const { comment, proposal } = setup();
    const added = applyReviewDiscussion(proposal, {
      answer: "Added",
      reviewComments: [{ ...comment("a", "Also check null"), id: null }],
      reviewEvent: null,
      reviewBody: null,
    }).proposal.reviewComments;
    expect(added.map((c) => c.body)).toEqual([
      "Rename this",
      "Add a test",
      "Also check null",
    ]);
    expect(["a", "b", ""]).not.toContain(added[2].id);
  });
});

describe("ownComments", () => {
  it("keeps the user's comments that get posted, still theirs after Claude rewords one", () => {
    const proposal = toProposal({
      reviewComments: [
        { id: "a", path: "a.ts", line: 1, body: "Claude's" },
        { id: "b", path: "a.ts", line: 2, body: "Mine", mine: true },
        { id: "c", path: "a.ts", line: 3, body: "", mine: true },
      ],
    });
    expect(ownComments(proposal).map((c) => c.id)).toEqual(["b"]);
    expect(
      ownComments(
        applyReviewDiscussion(proposal, {
          answer: "Reworded",
          reviewComments: [{ id: "b", path: "a.ts", line: 2, body: "Ours" }],
        }).proposal,
      ).map((c) => c.body),
    ).toEqual(["Ours"]);
  });
});

describe("postedComments", () => {
  it("leaves out the comments the user removed and the empty ones", () => {
    expect(
      postedComments(
        toProposal({
          reviewComments: [
            { path: "a.ts", line: 1, body: "Keep" },
            { path: "a.ts", line: 2, body: "Drop", removed: true },
            { path: "a.ts", line: 3, body: " " },
          ],
        }),
      ).map((c) => c.body),
    ).toEqual(["Keep"]);
  });
});

describe("ruleProposals", () => {
  it("reads the rules Claude proposes, without the ones missing a title or a text", () => {
    expect(
      ruleProposals({
        rules: [
          {
            guidelineId: null,
            title: " Lint ",
            body: "Don't comment on lint issues: CI enforces them.",
            everyRepository: true,
            everyKind: false,
          },
          { guidelineId: "g1", title: "Empty", body: " " },
        ],
      }),
    ).toEqual([
      {
        guidelineId: null,
        title: "Lint",
        body: "Don't comment on lint issues: CI enforces them.",
        everyRepository: true,
        everyKind: false,
      },
    ]);
    expect(ruleProposals({ summary: "No rules" })).toEqual([]);
  });
});

describe("unescapeOutput", () => {
  it("repairs the texts Claude escaped twice, anywhere in its output", () => {
    expect(
      unescapeOutput({
        summary: 'Fixed it.\\n\\n**Cause:** the \\"admin\\" check\\n- one',
        replies: [{ body: "Done.\\nSee `a\\\\b`", resolve: true }],
        reviewEvent: null,
      }),
    ).toEqual({
      summary: 'Fixed it.\n\n**Cause:** the "admin" check\n- one',
      replies: [{ body: "Done.\nSee `a\\b`", resolve: true }],
      reviewEvent: null,
    });
  });

  it("leaves the texts Claude wrote as meant", () => {
    const output = {
      // Real line breaks, beside a `\n` in code
      summary: "Split on `\\n`.\n\nDone.",
      // One line, with a `\n` in code and a quote
      commitMessage: 'fix: split on "\\n"',
      // One line, with a `\n` only in code
      reviewBody: "Use `split('\\n')` here",
      prBody: "No escapes at all",
    };
    expect(unescapeOutput(output)).toEqual(output);
  });
});
