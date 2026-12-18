import { db } from "./database";
import { ownCommentsTask, removalTask } from "./claude/prompts";
import { learn, reviseRule, runClaude, runningCount } from "./claude/run";
import type { PullSnapshot } from "./github/pulls";
import { ownComments, toProposal } from "./proposal";
import { getNumberSetting, SETTINGS } from "./settings";

/** The run whose Claude Code session the current proposal comes from: revisions and discussions resume it */
export const latestSession = (workItemId: string) =>
  db.run.findFirst({
    where: { workItemId, status: "SUCCEEDED", sessionId: { not: null } },
    orderBy: { startedAt: "desc" },
  });

let timer: NodeJS.Timeout | null = null;
let ticking = false;

/** Starts Claude runs for queued items, oldest first, up to the concurrency setting */
const tick = async () => {
  if (ticking) return;
  ticking = true;
  try {
    const concurrency = await getNumberSetting(SETTINGS.concurrency, 2);
    const free = concurrency - runningCount();
    if (free <= 0) return;

    const items = await db.workItem.findMany({
      where: { status: "QUEUED" },
      orderBy: { updatedAt: "asc" },
      take: free,
      include: { repository: true },
    });

    for (const item of items) {
      const previous = await latestSession(item.id);
      const run = await db.run.create({
        data: {
          workItemId: item.id,
          trigger: item.feedback
            ? "Revision requested"
            : item.reasons.join(", ") || "Manual run",
          feedback: item.feedback,
        },
      });
      // The feedback is cleared when the run ends, so a run interrupted by a restart is queued again with it
      await db.workItem.update({
        where: { id: item.id },
        data: { status: "RUNNING" },
      });
      void runClaude(item, run, previous?.sessionId ?? null).finally(
        wakeScheduler,
      );
    }
  } catch (error) {
    console.error("Scheduler:", error);
  } finally {
    ticking = false;
  }
};

export const wakeScheduler = () => {
  void tick();
};

/**
 * What a discussion is about: a review thread or a conversation comment on the user's PR, the changes
 * to one of its files and one of their hunks (none on a follow-up), or an inline comment of the review
 * proposed for someone else's
 */
type Subject =
  | { threadId: string }
  | { conversationCommentId: string }
  | { path: string; hunk: string | null }
  | { commentId: string };

const commentLocation = (proposal: unknown, commentId: string) => {
  const comment = toProposal(proposal).reviewComments.find(
    (c) => c.id === commentId,
  );
  if (!comment)
    throw new Error("This comment is no longer part of the proposed review");
  return `${comment.path}:${comment.line}`;
};

/** Where a discussion is, for its run's trigger */
const location = (
  item: { snapshot: unknown; proposal: unknown },
  subject: Subject,
) => {
  if ("commentId" in subject)
    return commentLocation(item.proposal, subject.commentId);
  const pull = item.snapshot as unknown as PullSnapshot;
  if ("conversationCommentId" in subject) {
    const comment = pull.comments.find(
      (c) => c.id === subject.conversationCommentId,
    );
    if (!comment) throw new Error("This comment is no longer on the PR");
    return `@${comment.author}'s comment`;
  }
  if (!("threadId" in subject)) return subject.path;
  const thread = pull.threads.find((t) => t.id === subject.threadId);
  if (!thread) throw new Error("This thread is no longer on the PR");
  return `${thread.path}${thread.line ? `:${thread.line}` : ""}`;
};

/**
 * Sends the user's message about a proposal to Claude, resuming its session.
 * It starts right away rather than waiting for a free slot: the user is waiting for the answer.
 */
export const discuss = async (
  id: string,
  subject: Subject,
  message: string,
) => {
  if (!message.trim()) throw new Error("Write a message first");
  const item = await db.workItem.findUniqueOrThrow({
    where: { id },
    include: { repository: true },
  });
  if (item.kind !== ("commentId" in subject ? "REVIEW_REQUEST" : "AUTHORED_PR"))
    throw new Error("This proposal has nothing like that to discuss");
  const where = location(item, subject);
  const session = await latestSession(id);
  if (!session) throw new Error("Claude has no session on this PR yet");
  // Claimed in one statement, so two messages sent at once can't both resume the session
  const { count } = await db.workItem.updateMany({
    where: { id, status: "READY" },
    data: { status: "RUNNING", error: null },
  });
  if (count === 0)
    throw new Error("Only a proposal waiting for your review can be discussed");
  const run = await db.run.create({
    data: {
      ...subject,
      workItemId: id,
      trigger: `Discussion on ${where}`,
      feedback: message.trim(),
      // Resuming keeps the session id: set now, it shows the message in the discussion while Claude works
      sessionId: session.sessionId,
    },
  });
  void runClaude(item, run, session.sessionId).finally(wakeScheduler);
};

/**
 * Tells Claude why the user removed an inline comment from the review it proposed, for it to
 * propose a rule. The item stays ready: the user is in the middle of the review.
 */
export const explainRemoval = async (
  id: string,
  commentId: string,
  why: string,
) => {
  if (!why.trim()) throw new Error("Say why first");
  const item = await db.workItem.findUniqueOrThrow({
    where: { id },
    include: { repository: true },
  });
  const session = await latestSession(id);
  if (!session?.sessionId)
    throw new Error("Claude has no session on this PR yet");
  const run = await db.run.create({
    data: {
      workItemId: id,
      commentId,
      trigger: `Removed the comment on ${commentLocation(item.proposal, commentId)}`,
      feedback: why.trim(),
    },
  });
  void learn(item, run, session.sessionId, removalTask);
};

/**
 * Sends the user's message about a rule Claude proposed. It starts right away, and leaves the item as
 * it is: the rule is apart from the proposal, and is often discussed once the item is handled.
 */
export const discussRule = async (id: string, message: string) => {
  if (!message.trim()) throw new Error("Write a message first");
  const proposal = await db.guidelineProposal.findUniqueOrThrow({
    where: { id },
    include: {
      run: { include: { workItem: { include: { repository: true } } } },
    },
  });
  if (
    await db.run.findFirst({
      where: { guidelineProposalId: id, status: "RUNNING" },
    })
  )
    throw new Error("Claude is still answering your last message");
  const run = await db.run.create({
    data: {
      workItemId: proposal.run.workItemId,
      guidelineProposalId: id,
      trigger: `Discussion on the rule "${proposal.title}"`,
      feedback: message.trim(),
    },
  });
  void reviseRule(proposal.run.workItem, run, id);
};

/** Has Claude propose rules from the inline comments the user added themselves to the review they just submitted */
export const learnFromOwnComments = async (id: string) => {
  const item = await db.workItem.findUniqueOrThrow({
    where: { id },
    include: { repository: true },
  });
  const comments = ownComments(toProposal(item.proposal));
  const session = await latestSession(id);
  if (comments.length === 0 || !session?.sessionId) return;
  const run = await db.run.create({
    data: {
      workItemId: id,
      trigger: "Your own comments in the review",
      feedback: comments
        .map((c) => `${c.path}:${c.line}\n${c.body.trim()}`)
        .join("\n\n"),
    },
  });
  void learn(item, run, session.sessionId, ownCommentsTask);
};

export const startScheduler = async () => {
  // Re-running from scratch would throw away the proposal an interrupted discussion was about
  const discussions = await db.run.findMany({
    where: {
      status: "RUNNING",
      OR: [
        { threadId: { not: null } },
        { conversationCommentId: { not: null } },
        { path: { not: null } },
        { commentId: { not: null } },
      ],
    },
  });
  // Runs don't survive a restart
  await db.run.updateMany({
    where: { status: "RUNNING" },
    data: {
      status: "FAILED",
      error: "Interrupted by a restart",
      finishedAt: new Date(),
    },
  });
  await db.workItem.updateMany({
    where: {
      status: "RUNNING",
      id: { in: discussions.map((run) => run.workItemId) },
    },
    data: { status: "READY" },
  });
  await db.workItem.updateMany({
    where: { status: "RUNNING" },
    data: { status: "QUEUED" },
  });
  await db.workItem.updateMany({
    where: { status: "APPLYING" },
    data: { status: "FAILED", error: "Interrupted while applying" },
  });

  if (timer) clearInterval(timer);
  timer = setInterval(tick, 5000);
  void tick();
};
