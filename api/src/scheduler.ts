import { db } from "./database";
import { runClaude, runningCount } from "./claude/run";
import type { PullSnapshot } from "./github/pulls";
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

/** What a discussion is about: a review thread, or the changes to a file and one of their hunks (none on a follow-up) */
type Subject = { threadId: string } | { path: string; hunk: string | null };

/** Where a discussion is, for its run's trigger */
const location = (snapshot: PullSnapshot, subject: Subject) => {
  if (!("threadId" in subject)) return subject.path;
  const thread = snapshot.threads.find((t) => t.id === subject.threadId);
  if (!thread) throw new Error("This thread is no longer on the PR");
  return `${thread.path}${thread.line ? `:${thread.line}` : ""}`;
};

/**
 * Sends the user's message about their PR's proposal to Claude, resuming its session.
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
  if (item.kind !== "AUTHORED_PR")
    throw new Error("Only proposals for your own PRs can be discussed");
  const where = location(item.snapshot as unknown as PullSnapshot, subject);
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

export const startScheduler = async () => {
  // Re-running from scratch would throw away the proposal an interrupted discussion was about
  const discussions = await db.run.findMany({
    where: {
      status: "RUNNING",
      OR: [{ threadId: { not: null } }, { path: { not: null } }],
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
