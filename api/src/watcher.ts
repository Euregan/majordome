import { isDeepStrictEqual } from "node:util";
import { db } from "./database";
import { Prisma, type Repository, type WorkItemKind } from "./generated/prisma";
import { removeWorktree, worktreeHash } from "./git";
import { getRepository, listTeamMembers } from "./github/client";
import {
  analyzeAuthored,
  analyzeReview,
  fetchAuthoredPulls,
  fetchPull,
  fetchPullSummary,
  fetchReviewPulls,
  fetchTeamReviewPulls,
  withTeamRequests,
  type PullSnapshot,
  type PullSummary,
} from "./github/pulls";
import {
  canceledPullUrls,
  fetchIssue,
  listTriageIssues,
  pullReviewUrls,
  type IssueSnapshot,
} from "./linear/client";
import { proposalStarted, reviewMarks } from "./proposal";
import { changedSince, fingerprint } from "./fingerprint";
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
  // Review requests only: who of the watched GitHub teams is asked. Left as it is when undefined
  requestedFrom?: Array<string>;
  // Only set when the user adds the item: the watcher never clears it
  manual?: boolean;
  // Listed without a run when first seen; only a later change queues one
  quiet?: boolean;
};

const pullObservation = (
  kind: "AUTHORED_PR" | "REVIEW_REQUEST",
  repository: Repository,
  pull: PullSnapshot,
  login: string,
  reviewUrls: Map<string, string>,
): Observation => ({
  kind,
  repositoryId: repository.id,
  externalId: String(pull.number),
  title: pull.title,
  url: reviewUrls.get(pull.url.toLowerCase()) ?? pull.url,
  branch: pull.headRefName,
  baseBranch: pull.baseRefName,
  headSha: pull.headSha,
  snapshot: pull,
  ...analyze(kind, pull, login, repository.ignoredChecks),
});

const issueObservation = (
  repositoryId: string,
  issue: IssueSnapshot,
): Observation => ({
  kind: "TRIAGE_ISSUE",
  repositoryId,
  externalId: issue.id,
  identifier: issue.identifier,
  title: issue.title,
  url: issue.url,
  branch: issue.branchName,
  snapshot: issue,
  ...analyze("TRIAGE_ISSUE", issue, "", []),
});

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
  ignoredChecks: Array<string>,
) =>
  "identifier" in snapshot
    ? {
        // One attempt per issue; the user can ask for more from the web app
        actionable: true,
        fingerprint: fingerprint({ issue: snapshot.id }),
        reasons: [`Priority: ${snapshot.priority}`],
      }
    : kind === "AUTHORED_PR"
      ? analyzeAuthored(snapshot, login, ignoredChecks)
      : analyzeReview(snapshot, login);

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
    requestedFrom: o.requestedFrom,
  };
  const existing = await db.workItem.findUnique({ where });

  if (!existing) {
    await db.workItem.create({
      data: {
        ...fields,
        kind: o.kind,
        repositoryId: o.repositoryId,
        externalId: o.externalId,
        status: o.actionable && !o.quiet ? "QUEUED" : "WATCHING",
        fingerprint: o.fingerprint,
        reasons: o.reasons,
        manual: o.manual,
      },
    });
    return o.actionable && !o.quiet;
  }
  if (o.manual && !existing.manual) {
    await db.workItem.update({
      where: { id: existing.id },
      data: { manual: true },
    });
  }
  // The fix's PR, open since its approval, is followed as an item of its own, even while the issue is still in triage. Adding it by hand reopens it
  if (
    existing.kind === "TRIAGE_ISSUE" &&
    existing.status === "CLOSED" &&
    (existing.snapshot as unknown as IssueSnapshot).pullRequestUrl &&
    !o.manual
  )
    return false;

  const changed = changedSince(existing.fingerprint, o.fingerprint);
  if (!changed && existing.fingerprint !== o.fingerprint) {
    // Same state in a newer fingerprint format: compare against it from now on
    await db.workItem.update({
      where: { id: existing.id },
      data: { fingerprint: o.fingerprint },
    });
  }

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
      const untouched =
        changed && !proposalStarted(marks, await worktreeHash(existing.id));
      if (untouched && o.actionable) return queue();
      // The user reviewed this head themselves, on GitHub: Claude's review is moot even if they'd started on it
      const reviewedByUser = o.kind === "REVIEW_REQUEST" && !o.actionable;
      if (untouched || reviewedByUser) {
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

const over = (issue: IssueSnapshot) =>
  issue.state === "completed" || issue.state === "canceled";

/** Items GitHub/Linear no longer list (merged, closed, review done, left triage, ticket canceled) */
const closeMissing = async (
  kind: WorkItemKind,
  repositoryIds: Array<string>,
  seen: Array<Seen>,
  keep?: (item: WorkItem & { repository: Repository }) => Promise<boolean>,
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
      manual: false,
    },
    include: { repository: true },
  });
  for (const item of candidates) {
    if (seenIds.has(`${item.repositoryId}/${item.externalId}`)) continue;
    if (keep && (await keep(item))) continue;
    await db.workItem.update({
      where: { id: item.id },
      data: { status: "CLOSED" },
    });
    await removeWorktree(item.id, item.repository).catch(console.error);
  }
};

const known = (pull: { mergeable?: string; mergeStateStatus?: string }) =>
  pull.mergeable !== "UNKNOWN" && pull.mergeStateStatus !== "UNKNOWN";

/**
 * The full PR behind a poll's summary: the stored snapshot while the summary's version
 * hasn't moved, else a fresh fetch. GitHub computes mergeability lazily and answers
 * UNKNOWN until it has (each push to the base branch resets it): asking for the one PR
 * starts the computation, and until it's done the last known values stay.
 */
const resolvePull = async (
  token: string,
  kind: "AUTHORED_PR" | "REVIEW_REQUEST",
  repositoryId: string,
  summary: PullSummary,
) => {
  const existing = await db.workItem.findUnique({
    where: {
      kind_repositoryId_externalId: {
        kind,
        repositoryId,
        externalId: String(summary.number),
      },
    },
  });
  const previous = existing?.snapshot as unknown as PullSnapshot | undefined;
  const pull =
    previous?.version === summary.version
      ? previous
      : await fetchPull(token, summary.owner, summary.repo, summary.number);

  if (known(summary)) {
    return {
      ...pull,
      mergeable: summary.mergeable,
      mergeStateStatus: summary.mergeStateStatus,
    };
  }
  if (pull !== previous && known(pull)) return pull;
  // Only the user's own PRs show whether they can be merged
  const single =
    kind === "AUTHORED_PR"
      ? await fetchPullSummary(
          token,
          summary.owner,
          summary.repo,
          summary.number,
        )
      : null;
  const fallback =
    single && known(single)
      ? single
      : previous && known(previous)
        ? previous
        : pull;
  return {
    ...pull,
    mergeable: fallback.mergeable,
    mergeStateStatus: fallback.mergeStateStatus,
  };
};

const repoFor = (repos: Array<Repository>, owner: string, name: string) =>
  repos.find(
    (r) =>
      r.owner.toLowerCase() === owner.toLowerCase() &&
      r.name.toLowerCase() === name.toLowerCase(),
  );

/** Other people's PRs asking a watched GitHub team or one of its members for a review */
const fetchTeamPulls = async (
  token: string,
  repos: Array<Repository>,
  login: string,
) => {
  const teams = await db.githubTeam.findMany({ where: { enabled: true } });
  if (teams.length === 0) return [];
  const members = await Promise.all(
    teams.map((t) => listTeamMembers(token, t.organization, t.slug)),
  );
  return fetchTeamReviewPulls(
    token,
    repos,
    teams.map((t) => `${t.organization}/${t.slug}`),
    // Asking the user is a request of their own, which review-requested:@me finds
    members.flat().filter((m) => m.toLowerCase() !== login.toLowerCase()),
  );
};

/**
 * A review Claude prepared on a team's request, and the user started on: it outlasts the request
 * (the teammate reviewed, or was unassigned) until the user submits or dismisses it, or the PR closes
 */
const startedTeamReview = async (
  token: string,
  item: WorkItem & { repository: Repository },
) =>
  item.status === "READY" &&
  proposalStarted(reviewMarks(item.proposal), await worktreeHash(item.id)) &&
  (
    await fetchPullSummary(
      token,
      item.repository.owner,
      item.repository.name,
      Number(item.externalId),
    )
  ).state === "OPEN";

const pollGithub = async (repos: Array<Repository>) => {
  const token = await getSetting(SETTINGS.githubToken);
  const login = await getSetting(SETTINGS.githubLogin);
  if (!token || !login || repos.length === 0) return false;

  const [authored, own, team] = await Promise.all([
    fetchAuthoredPulls(token, repos),
    fetchReviewPulls(token, repos),
    // A team gone or a token without read:org mustn't keep the user's own PRs from being polled
    fetchTeamPulls(token, repos, login).catch(
      (error: unknown) =>
        new Error(
          `Watching GitHub teams: ${error instanceof Error ? error.message : error}`,
        ),
    ),
  ]);
  const teamFailed = team instanceof Error;
  const reviews = withTeamRequests(own, teamFailed ? [] : team);
  const pullUrl = (pull: PullSummary) =>
    `https://github.com/${pull.owner}/${pull.repo}/pull/${pull.number}`;
  const linearKey = await getSetting(SETTINGS.linearApiKey);
  const pullUrls = [...authored, ...reviews.map((r) => r.pull)].map(pullUrl);
  // Left unseen, so closeMissing drops them like a closed PR
  const canceled = linearKey
    ? await canceledPullUrls(linearKey, pullUrls)
    : new Set<string>();
  const reviewUrls = await pullReviewUrls(linearKey, pullUrls);
  const seen: Array<Seen> = [];
  let queued = false;

  for (const summary of authored) {
    const repo = repoFor(repos, summary.owner, summary.repo);
    if (!repo || canceled.has(pullUrl(summary))) continue;
    const observation = pullObservation(
      "AUTHORED_PR",
      repo,
      await resolvePull(token, "AUTHORED_PR", repo.id, summary),
      login,
      reviewUrls,
    );
    seen.push(observation);
    queued = (await observe(observation)) || queued;
  }

  for (const { pull: summary, requested, requestedFrom } of reviews) {
    const repo = repoFor(repos, summary.owner, summary.repo);
    if (!repo || canceled.has(pullUrl(summary))) continue;
    const observation = {
      ...pullObservation(
        "REVIEW_REQUEST",
        repo,
        await resolvePull(token, "REVIEW_REQUEST", repo.id, summary),
        login,
        reviewUrls,
      ),
      requestedFrom,
    };
    seen.push(observation);
    queued =
      (await observe(
        requested
          ? observation
          : {
              ...observation,
              // Already reviewed: no new review until the author pushes again
              quiet: true,
              reasons: ["You reviewed it: reviewed again on a new push"],
            },
      )) || queued;
  }

  const repoIds = repos.map((r) => r.id);
  await closeMissing("AUTHORED_PR", repoIds, seen);
  await closeMissing(
    "REVIEW_REQUEST",
    repoIds,
    seen,
    async (item) =>
      item.requestedFrom.length > 0 &&
      // When the teams' requests weren't listed, the ones already found may well still be there
      (teamFailed || (await startedTeamReview(token, item))),
  );
  if (teamFailed) {
    // Thrown so the poll reports it, which loses what this poll queued
    if (queued) wakeScheduler();
    throw team;
  }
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
    const observation = issueObservation(team.repositoryId, issue);
    seen.push(observation);
    queued = (await observe(observation)) || queued;
  }

  await closeMissing(
    "TRIAGE_ISSUE",
    [...new Set(teams.map((t) => t.repositoryId!))],
    seen,
    // A prepared fix is still worth reviewing after someone moved the issue out of triage, unless it's done or canceled
    async (item) =>
      item.status === "READY" &&
      !over(await fetchIssue(apiKey, item.externalId)),
  );
  return queued;
};

const closeItem = async (item: {
  id: string;
  repository: { owner: string; name: string };
}) => {
  await db.workItem.update({
    where: { id: item.id },
    data: { status: "CLOSED" },
  });
  await removeWorktree(item.id, item.repository).catch(console.error);
};

/** Items added by hand: fetched one by one, closed only once merged, closed or done */
const pollManual = async () => {
  const items = await db.workItem.findMany({
    where: { manual: true, status: { not: "CLOSED" } },
    include: { repository: true },
  });
  if (items.length === 0) return false;
  const token = await getSetting(SETTINGS.githubToken);
  const login = await getSetting(SETTINGS.githubLogin);
  const apiKey = await getSetting(SETTINGS.linearApiKey);
  let queued = false;

  for (const item of items) {
    if (item.kind === "TRIAGE_ISSUE") {
      if (!apiKey) continue;
      const issue = await fetchIssue(apiKey, item.externalId);
      if (over(issue) && !["RUNNING", "APPLYING"].includes(item.status)) {
        await closeItem(item);
        continue;
      }
      queued =
        (await observe(issueObservation(item.repositoryId, issue))) || queued;
    } else {
      if (!token || !login) continue;
      const summary = await fetchPullSummary(
        token,
        item.repository.owner,
        item.repository.name,
        Number(item.externalId),
      );
      if (
        summary.state !== "OPEN" &&
        !["RUNNING", "APPLYING"].includes(item.status)
      ) {
        await closeItem(item);
        continue;
      }
      const pull = await resolvePull(
        token,
        item.kind,
        item.repositoryId,
        summary,
      );
      queued =
        (await observe(
          pullObservation(
            item.kind,
            item.repository,
            pull,
            login,
            await pullReviewUrls(apiKey, [pull.url]),
          ),
        )) || queued;
    }
  }
  return queued;
};

const findObserved = (o: Observation) =>
  db.workItem.findUniqueOrThrow({
    where: {
      kind_repositoryId_externalId: {
        kind: o.kind,
        repositoryId: o.repositoryId,
        externalId: o.externalId,
      },
    },
    include: { repository: true },
  });

/**
 * Starts tracking any PR (yours to fix, or anyone's to review) or Linear issue (to work on).
 * `input` is a PR URL or owner/name#123, a Linear issue URL or identifier (ENG-123).
 * `repositoryName` (owner/name) picks where an issue's fix goes when its team has no repository.
 */
export const addItem = async (
  input: string,
  repositoryName?: string | null,
) => {
  const pullMatch = input
    .trim()
    .match(
      /^(?:https?:\/\/)?(?:github\.com\/)?([\w.-]+)\/([\w.-]+?)(?:\/pull\/|#)(\d+)/,
    );
  const issueMatch = input
    .trim()
    .match(/(?:linear\.app\/[\w-]+\/issue\/)?\b([A-Za-z][A-Za-z0-9]*-\d+)\b/);

  if (pullMatch) {
    const token = await getSetting(SETTINGS.githubToken);
    const login = await getSetting(SETTINGS.githubLogin);
    if (!token || !login) throw new Error("Connect GitHub first (Settings)");
    const pull = await fetchPull(
      token,
      pullMatch[1],
      pullMatch[2],
      Number(pullMatch[3]),
    );
    if (pull.state !== "OPEN")
      throw new Error(`${pull.url} is ${pull.state.toLowerCase()}`);
    const repository = await ensureRepository(token, pull.owner, pull.repo);
    const observation = pullObservation(
      pull.author === login ? "AUTHORED_PR" : "REVIEW_REQUEST",
      repository,
      pull,
      login,
      await pullReviewUrls(await getSetting(SETTINGS.linearApiKey), [pull.url]),
    );
    if (await observe({ ...observation, manual: true })) wakeScheduler();
    return findObserved(observation);
  }

  if (issueMatch) {
    const apiKey = await getSetting(SETTINGS.linearApiKey);
    if (!apiKey) throw new Error("Connect Linear first (Settings)");
    const issue = await fetchIssue(apiKey, issueMatch[1].toUpperCase());
    const repositoryId = repositoryName
      ? (await repositoryByName(repositoryName)).id
      : (await db.linearTeam.findUnique({ where: { id: issue.teamId } }))
          ?.repositoryId;
    if (!repositoryId) {
      throw new Error(
        `${issue.identifier}'s team has no repository: say which repository the fix goes to`,
      );
    }
    const observation = issueObservation(repositoryId, issue);
    if (await observe({ ...observation, manual: true })) wakeScheduler();
    return findObserved(observation);
  }

  throw new Error(
    "Expected a GitHub PR (URL or owner/name#123) or a Linear issue (URL or ENG-123)",
  );
};

// A repository added just for one item isn't watched as a whole
const ensureRepository = async (token: string, owner: string, name: string) => {
  const existing = await db.repository.findFirst({
    where: {
      owner: { equals: owner, mode: "insensitive" },
      name: { equals: name, mode: "insensitive" },
    },
  });
  if (existing) return existing;
  const repo = await getRepository(token, owner, name);
  const [fullOwner, fullName] = repo.full_name.split("/");
  return db.repository.create({
    data: {
      owner: fullOwner,
      name: fullName,
      defaultBranch: repo.default_branch,
      enabled: false,
    },
  });
};

const repositoryByName = async (fullName: string) => {
  const [owner, name] = fullName.trim().split("/");
  const token = await getSetting(SETTINGS.githubToken);
  if (!owner || !name) throw new Error("Expected the repository as owner/name");
  if (!token) throw new Error("Connect GitHub first (Settings)");
  return ensureRepository(token, owner, name);
};

/** Queues a Claude run, with the user's feedback on the current proposal if any */
export const queueRun = async (id: string, feedback?: string | null) => {
  const item = await db.workItem.findUniqueOrThrow({
    where: { id },
    include: { repository: true },
  });
  if (["QUEUED", "RUNNING", "APPLYING"].includes(item.status))
    throw new Error("Claude is already on it");
  // The run covers everything up to the latest poll, so the watcher mustn't queue it again
  const { fingerprint, reasons } = analyze(
    item.kind,
    item.snapshot as unknown as PullSnapshot | IssueSnapshot,
    (await getSetting(SETTINGS.githubLogin)) ?? "",
    item.repository.ignoredChecks,
  );
  await db.workItem.update({
    where: { id },
    data: {
      status: "QUEUED",
      fingerprint,
      reasons,
      feedback: feedback?.trim() || null,
      error: null,
    },
  });
  wakeScheduler();
};

/** Stops tracking an item added by hand */
export const removeItem = async (id: string) => {
  const item = await db.workItem.findUniqueOrThrow({
    where: { id },
    include: { repository: true },
  });
  if (["RUNNING", "APPLYING"].includes(item.status)) {
    throw new Error("Claude is working on it: stop the run first");
  }
  await db.workItem.update({ where: { id }, data: { manual: false } });
  await closeItem(item);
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
    // After the searches, so an item both found and added by hand isn't observed concurrently
    results.push(
      await pollManual().catch((error) => {
        errors.push(String(error));
        return false;
      }),
    );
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
