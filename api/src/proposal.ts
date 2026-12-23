import { randomUUID } from "node:crypto";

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
    /** The guidelines Claude says it applied */
    guidelineIds: Array<string>;
  }>;
  reviewEvent: "COMMENT" | "APPROVE" | "REQUEST_CHANGES" | null;
  reviewBody: string | null;
  reviewComments: Array<{
    id: string;
    path: string;
    line: number;
    body: string;
    /** Taken out by the user: never posted, kept so they can bring it back and tell Claude why */
    removed: boolean;
    /** Written by the user, not Claude: what Claude learns from once the review is submitted */
    mine: boolean;
    /** On a line the PR removes, so on the old version of the file */
    deleted: boolean;
    guidelineIds: Array<string>;
  }>;
  prTitle: string | null;
  prBody: string | null;
  /** The guidelines Claude says it applied, beyond the ones its replies and inline comments carry */
  guidelineIds: Array<string>;
};

/**
 * Claude's structured output, with any text it escaped twice repaired. Now and then a long field comes back
 * with its line breaks and quotes as `\n` and `\"`, which would show as such. Such a text has no real line
 * break, has `\n` outside code, and reads as the inside of a JSON string: one Claude wrote as meant has an
 * unescaped quote, or its `\n` only in code, like a comment about `split('\n')`.
 */
export const unescapeOutput = (value: unknown): unknown => {
  if (typeof value === "string") {
    if (
      value.includes("\n") ||
      !value.replace(/`[^`]*`/g, "").includes("\\n")
    )
      return value;
    try {
      return JSON.parse(`"${value}"`) as string;
    } catch {
      return value;
    }
  }
  if (Array.isArray(value)) return value.map(unescapeOutput);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [key, unescapeOutput(entry)]),
    );
  return value;
};

const string = (value: unknown) => (typeof value === "string" ? value : null);
const array = (value: unknown) =>
  Array.isArray(value) ? (value as Array<Record<string, unknown>>) : [];
const strings = (value: unknown) =>
  Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string")
    : [];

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
      guidelineIds: strings(r.guidelineIds),
    })),
    reviewEvent:
      event === "COMMENT" || event === "APPROVE" || event === "REQUEST_CHANGES"
        ? event
        : null,
    reviewBody: string(value.reviewBody),
    reviewComments: array(value.reviewComments).map((c, index) => ({
      // A proposal stored before comments had ids: they were only ever removed by index, so the index is stable
      id: string(c.id) ?? String(index),
      path: string(c.path) ?? "",
      line: Number(c.line) || 1,
      body: string(c.body) ?? "",
      removed: c.removed === true,
      mine: c.mine === true,
      deleted: c.deleted === true,
      guidelineIds: strings(c.guidelineIds),
    })),
    prTitle: string(value.prTitle),
    prBody: string(value.prBody),
    guidelineIds: strings(value.guidelineIds),
  };
};

/** The inline comments that get posted */
export const postedComments = (proposal: Proposal) =>
  proposal.reviewComments.filter((c) => !c.removed && c.body.trim());

/** The inline comments the user wrote themselves, among the ones that get posted */
export const ownComments = (proposal: Proposal) =>
  postedComments(proposal).filter((c) => c.mine);

/**
 * Claude's output as a proposal. Dismissing a review comment ends its thread: the reply says why.
 * Inline comments get ids of their own, so what the user says about one never lands on another after a revision.
 */
export const proposalFromClaude = (output: unknown) => {
  const proposal = toProposal(output);
  return {
    ...proposal,
    reviewComments: proposal.reviewComments.map((comment) => ({
      ...comment,
      id: randomUUID(),
    })),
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
 * threads it answered again, its replies in the conversation when it rewrote them, and the
 * commit message replaced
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
  // Replies in the conversation have no thread to tell them apart: Claude returns all of them, or null to keep them
  const conversation = Array.isArray(value.conversationReplies)
    ? proposalFromClaude({ replies: value.conversationReplies }).replies
    : null;
  return {
    answer: string(value.answer) ?? "",
    proposal: {
      ...proposal,
      commitMessage: string(value.commitMessage) ?? proposal.commitMessage,
      replies: [
        ...proposal.replies
          .filter((current) => current.threadId !== null || !conversation)
          .map(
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
        ...(conversation ?? []),
      ],
    },
  };
};

/**
 * Claude's output in a discussion about an inline comment of the review it proposed: its answer,
 * and the review with the comments it changed or added, and the verdict and top-level comment when it changed them
 */
export const applyReviewDiscussion = (proposal: Proposal, output: unknown) => {
  const value = (output ?? {}) as Record<string, unknown>;
  const event = string(value.reviewEvent);
  const changed = array(value.reviewComments).map((c) => ({
    id: string(c.id),
    path: string(c.path) ?? "",
    line: Number(c.line) || 1,
    body: string(c.body) ?? "",
    guidelineIds: strings(c.guidelineIds),
  }));
  return {
    answer: string(value.answer) ?? "",
    proposal: {
      ...proposal,
      reviewEvent:
        event === "COMMENT" ||
        event === "APPROVE" ||
        event === "REQUEST_CHANGES"
          ? event
          : proposal.reviewEvent,
      reviewBody: string(value.reviewBody) ?? proposal.reviewBody,
      reviewComments: [
        ...proposal.reviewComments.map((current) => {
          const change = changed.find((c) => c.id === current.id);
          if (!change) return current;
          // Claude drops a comment by emptying it: it stays, removed, so the user can bring it back
          return change.body.trim()
            ? {
                ...change,
                id: current.id,
                removed: false,
                mine: current.mine,
                deleted: current.deleted,
              }
            : { ...current, removed: true };
        }),
        ...changed
          .filter(
            (c) =>
              c.body.trim() &&
              !proposal.reviewComments.some((current) => current.id === c.id),
          )
          .map((c) => ({
            ...c,
            id: randomUUID(),
            removed: false,
            mine: false,
            deleted: false,
          })),
      ],
    },
  };
};

/** A rule Claude proposes from the user's feedback: a new guideline, or the new text of an existing one */
export type RuleProposal = {
  guidelineId: string | null;
  title: string;
  body: string;
  everyRepository: boolean;
  everyKind: boolean;
};

export const ruleProposals = (output: unknown): Array<RuleProposal> =>
  array(((output ?? {}) as Record<string, unknown>).rules)
    .map((rule) => ({
      guidelineId: string(rule.guidelineId),
      title: (string(rule.title) ?? "").trim(),
      body: (string(rule.body) ?? "").trim(),
      everyRepository: rule.everyRepository === true,
      everyKind: rule.everyKind === true,
    }))
    .filter((rule) => rule.title && rule.body);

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
