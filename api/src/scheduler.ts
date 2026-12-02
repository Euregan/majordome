import { db } from "./database";
import { runClaude, runningCount } from "./claude/run";
import { getNumberSetting, SETTINGS } from "./settings";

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
      const previous = await db.run.findFirst({
        where: {
          workItemId: item.id,
          status: "SUCCEEDED",
          sessionId: { not: null },
        },
        orderBy: { startedAt: "desc" },
      });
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

export const startScheduler = async () => {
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
