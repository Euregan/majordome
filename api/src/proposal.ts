/** What Claude proposes for an item, as stored in WorkItem.proposal and edited by the user */
export type Proposal = {
  summary: string;
  commitMessage: string | null;
  replies: Array<{
    threadId: string | null;
    context: string;
    body: string;
    resolve: boolean;
    outcome: "FIXED" | "ANSWERED" | "DISMISSED" | null;
  }>;
  reviewEvent: "COMMENT" | "APPROVE" | "REQUEST_CHANGES" | null;
  reviewBody: string | null;
  reviewComments: Array<{ path: string; line: number; body: string }>;
  prTitle: string | null;
  prBody: string | null;
};

const string = (value: unknown) => (typeof value === "string" ? value : null);
const array = (value: unknown) =>
  Array.isArray(value) ? (value as Array<Record<string, unknown>>) : [];

export const toProposal = (raw: unknown): Proposal => {
  const value = (raw ?? {}) as Record<string, unknown>;
  const event = string(value.reviewEvent);
  return {
    summary: string(value.summary) ?? "",
    commitMessage: string(value.commitMessage),
    replies: array(value.replies).map((r) => ({
      threadId: string(r.threadId),
      context: string(r.context) ?? "",
      body: string(r.body) ?? "",
      resolve: r.resolve === true,
      outcome:
        r.outcome === "FIXED" ||
        r.outcome === "ANSWERED" ||
        r.outcome === "DISMISSED"
          ? r.outcome
          : null,
    })),
    reviewEvent:
      event === "COMMENT" || event === "APPROVE" || event === "REQUEST_CHANGES"
        ? event
        : null,
    reviewBody: string(value.reviewBody),
    reviewComments: array(value.reviewComments).map((c) => ({
      path: string(c.path) ?? "",
      line: Number(c.line) || 1,
      body: string(c.body) ?? "",
    })),
    prTitle: string(value.prTitle),
    prBody: string(value.prBody),
  };
};

/** Claude's output as a proposal. Dismissing a review comment ends its thread: the reply says why. */
export const proposalFromClaude = (output: unknown) => {
  const proposal = toProposal(output);
  return {
    ...proposal,
    replies: proposal.replies.map((reply) => ({
      ...reply,
      resolve:
        reply.resolve ||
        (reply.outcome === "DISMISSED" && reply.threadId !== null),
    })),
  };
};

/**
 * Claude's output in a discussion: its answer, and the proposal with the replies to the
 * threads it answered again and the commit message replaced
 */
export const applyDiscussion = (
  proposal: Proposal,
  output: unknown,
  threadIds: Array<string>,
) => {
  const value = (output ?? {}) as Record<string, unknown>;
  // A reply to a thread that isn't on the PR couldn't be posted
  const replies = proposalFromClaude({ replies: value.replies }).replies.filter(
    (reply) => reply.threadId !== null && threadIds.includes(reply.threadId),
  );
  return {
    answer: string(value.answer) ?? "",
    proposal: {
      ...proposal,
      commitMessage: string(value.commitMessage) ?? proposal.commitMessage,
      replies: [
        ...proposal.replies.map(
          (current) =>
            replies.find((reply) => reply.threadId === current.threadId) ??
            current,
        ),
        ...replies.filter(
          (reply) =>
            !proposal.replies.some(
              (current) => current.threadId === reply.threadId,
            ),
        ),
      ],
    },
  };
};

/**
 * Stored next to the proposal: how to tell whether the user has started on it,
 * through an edit in the web app or a change to the worktree in their editor
 */
type ReviewMarks = { edited: boolean; worktreeHash: string | null };

/** Whether the user has started on a proposal. One stored before this was recorded counts as untouched. */
export const proposalStarted = (
  marks: ReviewMarks,
  currentWorktreeHash: string,
) =>
  marks.edited ||
  (marks.worktreeHash !== null && marks.worktreeHash !== currentWorktreeHash);

export const reviewMarks = (raw: unknown): ReviewMarks => {
  const value = (raw ?? {}) as Record<string, unknown>;
  return {
    edited: value.edited === true,
    worktreeHash: string(value.worktreeHash),
  };
};
