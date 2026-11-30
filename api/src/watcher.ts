import { isDeepStrictEqual } from "node:util";
import { db } from "./database";
import { Prisma, type Repository, type WorkItemKind } from "./generated/prisma";
import { removeWorktree, worktreeHash } from "./git";
import {
  analyzeAuthored,
  fetchAuthoredPulls,
  fetchReviewRequests,
  hash,
  type PullSnapshot,
} from "./github/pulls";
import { listTriageIssues, type IssueSnapshot } from "./linear/client";
import { reviewMarks } from "./proposal";
import { getNumberSetting, getSetting, SETTINGS } from "./settings";
import { wakeScheduler } from "./scheduler";

type Seen = { kind: WorkItemKind; repositoryId: string; externalId: string };

type Observation = Seen & {
  title: string;
  url: string;
  identifier?: string;
  branch?: string;
  baseBranch?: string;
  headSha?: string;
  snapshot: PullSnapshot | IssueSnapshot;
  actionable: boolean;
  fingerprint: string;
  reasons: Array<string>;
};

export const OUTDATED =
  "New activity since this proposal: run again to include it";

type WorkItem = NonNullable<Awaited<ReturnType<typeof db.workItem.findUnique>>>;

// Every poll observes every item; writing unchanged data would still bump updatedAt,
// which the inbox shows as when the item last changed
const updateIfChanged = async (
  existing: WorkItem,
  data: Prisma.WorkItemUpdateInput,
) => {
  const changed = Object.entries(data).some(
    ([key, value]) =>
      value !== undefined &&
      !isDeepStrictEqual(
        JSON.parse(JSON.stringify(value)),
        existing[key as keyof WorkItem],
      ),
  );
  if (changed) await db.workItem.update({ where: { id: existing.id }, data });
};

/** What needs doing on an item as of its snapshot, and a hash of it to notice changes */
export const analyze = (
  kind: WorkItemKind,
  snapshot: PullSnapshot | IssueSnapshot,
  login: string,
) =>
  "identifier" in snapshot
    ? {
        // One attempt per issue; the user can ask for more from the web app
        actionable: true,
        fingerprint: hash({ issue: snapshot.id }),
        reasons: [`New in triage (${snapshot.priority})`],
      }
    : kind === "AUTHORED_PR"
      ? analyzeAuthored(snapshot, login)
      : {
          // Reviewed again on every new push
          actionable: true,
          fingerprint: hash({ head: snapshot.headSha }),
          reasons: [`Review requested by ${snapshot.author}`],
        };

/** Records what GitHub/Linear show for an item and queues a Claude run when something new needs doing */
const observe = async (o: Observation) => {
  const where = {
    kind_repositoryId_externalId: {
      kind: o.kind,
      repositoryId: o.repositoryId,
      externalId: o.externalId,
    },
  };
  const fields = {
    title: o.title,
    url: o.url,
    identifier: o.identifier,
    branch: o.branch,
    baseBranch: o.baseBranch,
    headSha: o.headSha,
    snapshot: o.snapshot as unknown as Prisma.InputJsonValue,
  };
  const existing = await db.workItem.findUnique({ where });

  if (!existing) {
    await db.workItem.create({
      data: {
        ...fields,
        kind: o.kind,
        repositoryId: o.repositoryId,
        externalId: o.externalId,
        status: o.actionable ? "QUEUED" : "WATCHING",
        fingerprint: o.fingerprint,
        reasons: o.reasons,
      },
    });
    return o.actionable;
  }

  const changed = existing.fingerprint !== o.fingerprint;

  const queue = async () => {
    await db.workItem.update({
      where: { id: existing.id },
      data: {
        ...fields,
        status: "QUEUED",
        fingerprint: o.fingerprint,
        reasons: o.reasons,
        proposal: Prisma.DbNull,
        error: null,
      },
    });
    return true;
  };

  switch (existing.status) {
    case "QUEUED":
    case "RUNNING":
    case "APPLYING":
      // Compared again once the run is over
      await updateIfChanged(existing, fields);
      return false;
    case "READY": {
      const marks = reviewMarks(existing.proposal);
      // A proposal stored without a worktree hash counts as started: its worktree may hold the user's edits
      const untouched =
        changed &&
        !marks.edited &&
        marks.worktreeHash === (await worktreeHash(existing.id));
      if (untouched && o.actionable) return queue();
      if (untouched) {
        // What Claude answered is gone (threads resolved, CI fixed...): the proposal is moot
        await removeWorktree(
          existing.id,
          await db.repository.findUniqueOrThrow({
            where: { id: o.repositoryId },
          }),
        );
        await db.workItem.update({
          where: { id: existing.id },
          data: {
            ...fields,
            status: "WATCHING",
            fingerprint: o.fingerprint,
            reasons: [],
            proposal: Prisma.DbNull,
          },
        });
        return false;
      }
      // Don't throw away a proposal the user has started on
      await updateIfChanged(existing, {
        ...fields,
        reasons:
          changed && !existing.reasons.includes(OUTDATED)
            ? [...existing.reasons, OUTDATED]
            : existing.reasons,
      });
      return false;
    }
    default:
      if (o.actionable && changed) return queue();
      await updateIfChanged(existing, {
        ...fields,
        ...(existing.status === "CLOSED"
          ? { status: "WATCHING" as const }
          : {}),
        ...(!o.actionable ? { reasons: [], fingerprint: o.fingerprint } : {}),
      });
      return false;
  }
};

/** Items GitHub/Linear no longer list (merged, closed, review done, left triage) */
const closeMissing = async (
  kind: WorkItemKind,
  repositoryIds: Array<string>,
  seen: Array<Seen>,
) => {
  const seenIds = new Set(
    seen
      .filter((s) => s.kind === kind)
      .map((s) => `${s.repositoryId}/${s.externalId}`),
  );
  const candidates = await db.workItem.findMany({
    where: {
      kind,
      repositoryId: { in: repositoryIds },
      status: { notIn: ["CLOSED", "RUNNING", "APPLYING"] },
    },
    include: { repository: true },
  });
  for (const item of candidates) {
    if (seenIds.has(`${item.repositoryId}/${item.externalId}`)) continue;
    // A prepared triage fix is still worth reviewing after someone moved the issue out of triage
    if (kind === "TRIAGE_ISSUE" && item.status === "READY") continue;
    await db.workItem.update({
      where: { id: item.id },
      data: { status: "CLOSED" },
    });
    await removeWorktree(item.id, item.repository).catch(console.error);
  }
};

const repoFor = (repos: Array<Repository>, owner: string, name: string) =>
  repos.find(
    (r) =>
      r.owner.toLowerCase() === owner.toLowerCase() &&
      r.name.toLowerCase() === name.toLowerCase(),
  );

const pollGithub = async (repos: Array<Repository>) => {
  const token = await getSetting(SETTINGS.githubToken);
  const login = await getSetting(SETTINGS.githubLogin);
  if (!token || !login || repos.length === 0) return false;

  const [authored, reviews] = await Promise.all([
    fetchAuthoredPulls(token, repos),
    fetchReviewRequests(token, repos),
  ]);
  const seen: Array<Seen> = [];
  let queued = false;

  for (const pull of authored) {
    const repo = repoFor(repos, pull.owner, pull.repo);
    if (!repo) continue;
    const observation: Observation = {
      kind: "AUTHORED_PR",
      repositoryId: repo.id,
      externalId: String(pull.number),
      title: pull.title,
      url: pull.url,
      branch: pull.headRefName,
      baseBranch: pull.baseRefName,
      headSha: pull.headSha,
      snapshot: pull,
      ...analyze("AUTHORED_PR", pull, login),
    };
    seen.push(observation);
    queued = (await observe(observation)) || queued;
  }

  for (const pull of reviews) {
    const repo = repoFor(repos, pull.owner, pull.repo);
    if (!repo) continue;
    const observation: Observation = {
      kind: "REVIEW_REQUEST",
      repositoryId: repo.id,
      externalId: String(pull.number),
      title: pull.title,
      url: pull.url,
      branch: pull.headRefName,
      baseBranch: pull.baseRefName,
      headSha: pull.headSha,
      snapshot: pull,
      ...analyze("REVIEW_REQUEST", pull, login),
    };
    seen.push(observation);
    queued = (await observe(observation)) || queued;
  }

  const repoIds = repos.map((r) => r.id);
  await closeMissing("AUTHORED_PR", repoIds, seen);
  await closeMissing("REVIEW_REQUEST", repoIds, seen);
  return queued;
};

const pollLinear = async () => {
  const apiKey = await getSetting(SETTINGS.linearApiKey);
  if (!apiKey) return false;

  const teams = await db.linearTeam.findMany({
    where: { enabled: true, repositoryId: { not: null } },
  });
  const issues = await listTriageIssues(
    apiKey,
    teams.map((t) => t.id),
  );
  const seen: Array<Seen> = [];
  let queued = false;

  for (const issue of issues) {
    const team = teams.find((t) => t.id === issue.teamId);
    if (!team?.repositoryId) continue;
    const observation: Observation = {
      kind: "TRIAGE_ISSUE",
      repositoryId: team.repositoryId,
      externalId: issue.id,
      identifier: issue.identifier,
      title: issue.title,
      url: issue.url,
      branch: issue.branchName,
      snapshot: issue,
      ...analyze("TRIAGE_ISSUE", issue, ""),
    };
    seen.push(observation);
    queued = (await observe(observation)) || queued;
  }

  await closeMissing(
    "TRIAGE_ISSUE",
    [...new Set(teams.map((t) => t.repositoryId!))],
    seen,
  );
  return queued;
};

let polling: Promise<void> | null = null;
export let lastPoll: { at: Date; error: string | null } | null = null;

export const pollNow = () => {
  polling ??= (async () => {
    const errors: Array<string> = [];
    const repos = await db.repository.findMany({ where: { enabled: true } });
    const results = await Promise.all([
      pollGithub(repos).catch((error) => {
        errors.push(String(error));
        return false;
      }),
      pollLinear().catch((error) => {
        errors.push(String(error));
        return false;
      }),
    ]);
    if (errors.length) console.error("Poll failed:", ...errors);
    lastPoll = { at: new Date(), error: errors.join("\n") || null };
    if (results.some(Boolean)) wakeScheduler();
  })().finally(() => {
    polling = null;
  });
  return polling;
};

export const startWatching = () => {
  const loop = async () => {
    await pollNow();
    setTimeout(
      loop,
      (await getNumberSetting(SETTINGS.pollInterval, 60)) * 1000,
    );
  };
  loop();
};
