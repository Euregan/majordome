import { createHash } from "node:crypto";
import { fingerprint as toFingerprint } from "../fingerprint";
import { graphql } from "./client";

export type Comment = {
  id: string;
  author: string;
  body: string;
  createdAt: string;
  url: string;
};

export type Thread = {
  id: string;
  isResolved: boolean;
  isOutdated: boolean;
  path: string;
  line: number | null;
  // The code the thread is about: a diff hunk that ends at the commented line
  diffHunk: string | null;
  comments: Array<Comment>;
};

export type Check = {
  name: string;
  // SUCCESS, FAILURE, PENDING, NEUTRAL, SKIPPED, CANCELLED, TIMED_OUT, ...
  state: string;
  url: string | null;
  // GitHub Actions job id, to fetch logs
  jobId: number | null;
};

export type Review = { author: string; state: string; commitId: string | null };

export type PullSnapshot = {
  number: number;
  title: string;
  url: string;
  body: string;
  author: string;
  isDraft: boolean;
  // OPEN, CLOSED or MERGED
  state: string;
  owner: string;
  repo: string;
  headRefName: string;
  baseRefName: string;
  headSha: string;
  // MERGEABLE, CONFLICTING, UNKNOWN
  mergeable: string;
  // CLEAN when GitHub would let the user merge right now (reviews, checks, branch rules all satisfied)
  mergeStateStatus?: string;
  // APPROVED, CHANGES_REQUESTED, REVIEW_REQUIRED, or null when no review is required
  reviewDecision?: string | null;
  // ISO date of the last change GitHub records on the PR (push, comment, review, label...)
  updatedAt: string;
  // The PR against its base branch, as GitHub counts it. Missing from snapshots stored before it was recorded
  size?: { files: number; additions: number; deletions: number };
  // How many people and teams are asked to review and haven't yet. Bots don't count: their reviews
  // can't approve. A count rather than names, which take the read:org scope for teams. Missing from
  // snapshots stored before it was recorded
  reviewRequests?: number;
  // The PullSummary version this snapshot was fetched at: a different one means refetch
  version: string;
  threads: Array<Thread>;
  // Conversation comments and review summaries
  comments: Array<Comment>;
  // Who reviewed which commit, to tell when the user reviewed the head outside Majordome
  reviews: Array<Review>;
  checks: Array<Check>;
};

const CHECK_COUNTS = `checkRunCountsByState { state count } statusContextCountsByState { state count }`;

type CheckCounts = {
  checkRunCountsByState: Array<{ state: string; count: number }>;
  statusContextCountsByState: Array<{ state: string; count: number }>;
};

const PULL_FIELDS = `
  number title url body isDraft state headRefName baseRefName headRefOid mergeable mergeStateStatus reviewDecision updatedAt additions deletions changedFiles
  author { login __typename }
  repository { owner { login } name }
  reviewRequests(first: 20) {
    totalCount
    nodes { requestedReviewer { __typename } }
  }
  reviewThreads(first: 100) {
    nodes {
      id isResolved isOutdated path line
      comments(first: 50) { nodes { id author { login __typename } body createdAt url diffHunk } }
    }
  }
  comments(last: 50) { nodes { id author { login __typename } body createdAt url } }
  reviews(last: 30) { nodes { id author { login __typename } body submittedAt url state commit { oid } } }
  commits(last: 1) {
    nodes { commit { statusCheckRollup { contexts(first: 100) { ${CHECK_COUNTS} nodes {
      __typename
      ... on CheckRun { name conclusion status detailsUrl databaseId checkSuite { app { slug } } }
      ... on StatusContext { context state targetUrl }
    } } } } }
  }
`;

type Author = { login: string; __typename: string } | null;

// GraphQL returns bot logins without the [bot] suffix the REST API and the web UI show
const authorLogin = (author: Author) =>
  !author
    ? "ghost"
    : author.__typename === "Bot"
      ? `${author.login}[bot]`
      : author.login;
type RawComment = {
  id: string;
  author: Author;
  body: string;
  createdAt: string;
  url: string;
};
type RawPull = {
  number: number;
  title: string;
  url: string;
  body: string;
  isDraft: boolean;
  state: string;
  headRefName: string;
  baseRefName: string;
  headRefOid: string;
  mergeable: string;
  mergeStateStatus: string;
  reviewDecision: string | null;
  updatedAt: string;
  additions: number;
  deletions: number;
  changedFiles: number;
  author: Author;
  repository: { owner: { login: string }; name: string };
  reviewRequests: {
    totalCount: number;
    nodes: Array<{
      requestedReviewer: {
        __typename: "User" | "Team" | "Bot" | "Mannequin";
      } | null;
    }>;
  };
  reviewThreads: {
    nodes: Array<{
      id: string;
      isResolved: boolean;
      isOutdated: boolean;
      path: string;
      line: number | null;
      comments: { nodes: Array<RawComment & { diffHunk: string }> };
    }>;
  };
  comments: { nodes: Array<RawComment> };
  reviews: {
    nodes: Array<{
      id: string;
      author: Author;
      body: string;
      submittedAt: string;
      url: string;
      state: string;
      commit: { oid: string } | null;
    }>;
  };
  commits: {
    nodes: Array<{
      commit: {
        statusCheckRollup: {
          contexts: CheckCounts & {
            nodes: Array<
              | {
                  __typename: "CheckRun";
                  name: string;
                  conclusion: string | null;
                  status: string;
                  detailsUrl: string | null;
                  databaseId: number;
                  checkSuite: { app: { slug: string } | null } | null;
                }
              | {
                  __typename: "StatusContext";
                  context: string;
                  state: string;
                  targetUrl: string | null;
                }
            >;
          };
        } | null;
      };
    }>;
  };
};

const comment = (c: RawComment): Comment => ({
  id: c.id,
  author: authorLogin(c.author),
  body: c.body,
  createdAt: c.createdAt,
  url: c.url,
});

const toSnapshot = (pull: RawPull): PullSnapshot => ({
  number: pull.number,
  title: pull.title,
  url: pull.url,
  body: pull.body,
  author: authorLogin(pull.author),
  isDraft: pull.isDraft,
  state: pull.state,
  owner: pull.repository.owner.login,
  repo: pull.repository.name,
  headRefName: pull.headRefName,
  baseRefName: pull.baseRefName,
  headSha: pull.headRefOid,
  mergeable: pull.mergeable,
  mergeStateStatus: pull.mergeStateStatus,
  reviewDecision: pull.reviewDecision,
  updatedAt: pull.updatedAt,
  size: {
    files: pull.changedFiles,
    additions: pull.additions,
    deletions: pull.deletions,
  },
  version: versionOf(pull),
  reviewRequests: pull.reviewRequests.nodes.filter(
    ({ requestedReviewer }) =>
      requestedReviewer?.__typename === "User" ||
      requestedReviewer?.__typename === "Team",
  ).length,
  threads: pull.reviewThreads.nodes.map((t) => ({
    id: t.id,
    isResolved: t.isResolved,
    isOutdated: t.isOutdated,
    path: t.path,
    line: t.line,
    diffHunk: t.comments.nodes[0]?.diffHunk ?? null,
    comments: t.comments.nodes.map(comment),
  })),
  reviews: pull.reviews.nodes.map((r) => ({
    author: authorLogin(r.author),
    state: r.state,
    commitId: r.commit?.oid ?? null,
  })),
  comments: [
    ...pull.comments.nodes.map(comment),
    ...pull.reviews.nodes
      .filter((r) => r.body.trim())
      .map((r) => ({
        id: r.id,
        author: authorLogin(r.author),
        body:
          r.state === "CHANGES_REQUESTED"
            ? `(Requested changes) ${r.body}`
            : r.body,
        createdAt: r.submittedAt,
        url: r.url,
      })),
  ].sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
  checks: (
    pull.commits.nodes[0]?.commit.statusCheckRollup?.contexts.nodes ?? []
  ).map((c) =>
    c.__typename === "CheckRun"
      ? {
          name: c.name,
          state:
            c.status === "COMPLETED" ? (c.conclusion ?? "NEUTRAL") : "PENDING",
          url: c.detailsUrl,
          jobId:
            c.checkSuite?.app?.slug === "github-actions" ? c.databaseId : null,
        }
      : { name: c.context, state: c.state, url: c.targetUrl, jobId: null },
  ),
});

/**
 * A full PR costs about 50 GitHub API points (threads x comments), so polling every PR
 * every minute runs through the 5,000 points/hour. Polls fetch these cheap fields instead,
 * and only fetch a PR in full when they changed.
 */
const SUMMARY_FIELDS = `
  number updatedAt headRefOid mergeable mergeStateStatus reviewDecision isDraft state
  repository { owner { login } name }
  reviewRequests { totalCount }
  commits(last: 1) { nodes { commit { statusCheckRollup { contexts(first: 1) { ${CHECK_COUNTS} } } } } }
`;

type RawSummary = {
  number: number;
  updatedAt: string;
  headRefOid: string;
  mergeable: string;
  mergeStateStatus: string;
  reviewDecision: string | null;
  isDraft: boolean;
  state: string;
  repository: { owner: { login: string }; name: string };
  reviewRequests: { totalCount: number };
  commits: {
    nodes: Array<{
      commit: { statusCheckRollup: { contexts: CheckCounts } | null };
    }>;
  };
};

export type PullSummary = {
  owner: string;
  repo: string;
  number: number;
  state: string;
  // Kept apart from the version: GitHub answers UNKNOWN until it has computed them
  mergeable: string;
  mergeStateStatus: string;
  version: string;
};

// Bumped when PullSnapshot gains fields, so stored snapshots are fetched again
const SNAPSHOT_SHAPE = 5;

/**
 * updatedAt covers pushes, comments and reviews, but not CI finishing. The checks count
 * by state rather than by the rollup's overall state, which stays FAILURE once one check
 * failed and so misses the others finishing. The review requests count makes asking for
 * a review show at the next poll.
 */
export const versionOf = (
  pull: Omit<
    RawSummary,
    "number" | "repository" | "mergeable" | "mergeStateStatus"
  >,
) => {
  const counts = pull.commits.nodes[0]?.commit.statusCheckRollup?.contexts;
  return hash({
    shape: SNAPSHOT_SHAPE,
    updatedAt: pull.updatedAt,
    head: pull.headRefOid,
    reviewDecision: pull.reviewDecision,
    reviewRequests: pull.reviewRequests.totalCount,
    isDraft: pull.isDraft,
    state: pull.state,
    checks: counts
      ? [counts.checkRunCountsByState, counts.statusContextCountsByState]
      : null,
  });
};

const toSummary = (pull: RawSummary): PullSummary => ({
  owner: pull.repository.owner.login,
  repo: pull.repository.name,
  number: pull.number,
  state: pull.state,
  mergeable: pull.mergeable,
  mergeStateStatus: pull.mergeStateStatus,
  version: versionOf(pull),
});

const search = async (token: string, query: string) => {
  const data = await graphql<{
    search: { nodes: Array<RawSummary | Record<string, never>> };
  }>(
    token,
    `query($q: String!) { search(query: $q, type: ISSUE, first: 50) { nodes { ... on PullRequest { ${SUMMARY_FIELDS} } } } }`,
    { q: query },
  );
  return data.search.nodes
    .filter((n): n is RawSummary => "number" in n)
    .map(toSummary);
};

/** One PR's summary: about 1 point, and asking starts GitHub's mergeability computation */
export const fetchPullSummary = async (
  token: string,
  owner: string,
  name: string,
  number: number,
) => {
  const data = await graphql<{
    repository: { pullRequest: RawSummary | null } | null;
  }>(
    token,
    `query($owner: String!, $name: String!, $number: Int!) {
      repository(owner: $owner, name: $name) { pullRequest(number: $number) { ${SUMMARY_FIELDS} } }
    }`,
    { owner, name, number },
  );
  const pull = data.repository?.pullRequest;
  if (!pull) throw new Error(`${owner}/${name}#${number} not found`);
  return toSummary(pull);
};

/** One PR, wherever it is: for items added by hand */
export const fetchPull = async (
  token: string,
  owner: string,
  name: string,
  number: number,
) => {
  const data = await graphql<{
    repository: { pullRequest: RawPull | null } | null;
  }>(
    token,
    `query($owner: String!, $name: String!, $number: Int!) {
      repository(owner: $owner, name: $name) { pullRequest(number: $number) { ${PULL_FIELDS} } }
    }`,
    { owner, name, number },
  );
  const pull = data.repository?.pullRequest;
  if (!pull) throw new Error(`${owner}/${name}#${number} not found`);
  return toSnapshot(pull);
};

const repoQualifiers = (repos: Array<{ owner: string; name: string }>) =>
  repos.map((r) => `repo:${r.owner}/${r.name}`).join(" ");

// GitHub limits the search query length: batch the repositories
const inBatches = async (
  repos: Array<{ owner: string; name: string }>,
  fetch: (qualifiers: string) => Promise<Array<PullSummary>>,
) => {
  const results: Array<PullSummary> = [];
  for (let i = 0; i < repos.length; i += 10) {
    results.push(...(await fetch(repoQualifiers(repos.slice(i, i + 10)))));
  }
  return results;
};

export const fetchAuthoredPulls = (
  token: string,
  repos: Array<{ owner: string; name: string }>,
) =>
  inBatches(repos, (q) =>
    search(token, `is:pr is:open archived:false author:@me ${q}`),
  );

/**
 * PRs waiting on the user's review, and PRs they already reviewed: GitHub drops the
 * request once they review, but the author may push again without asking anew
 */
export const fetchReviewPulls = async (
  token: string,
  repos: Array<{ owner: string; name: string }>,
) => {
  const requested = await inBatches(repos, (q) =>
    search(token, `is:pr is:open archived:false review-requested:@me ${q}`),
  );
  const reviewed = await inBatches(repos, (q) =>
    search(
      token,
      `is:pr is:open archived:false reviewed-by:@me -author:@me ${q}`,
    ),
  );
  const key = (pull: PullSummary) =>
    `${pull.owner}/${pull.repo}#${pull.number}`;
  const requestedKeys = new Set(requested.map(key));
  return [
    ...requested.map((pull) => ({ pull, requested: true })),
    ...reviewed
      .filter((pull) => !requestedKeys.has(key(pull)))
      .map((pull) => ({ pull, requested: false })),
  ];
};

type RequestedReviewer =
  | { __typename: "User"; login: string }
  | { __typename: "Team"; combinedSlug: string }
  | { __typename: "Bot" | "Mannequin" };

/**
 * Who among `teams` (org/slug) and `members` (logins) a PR's pending review requests ask,
 * named as GitHub does: teams as org/slug, members by login
 */
export const teamRequests = (
  requested: Array<RequestedReviewer | null>,
  teams: Array<string>,
  members: Array<string>,
) => {
  const watchedTeams = new Set(teams.map((t) => t.toLowerCase()));
  const watchedMembers = new Set(members.map((m) => m.toLowerCase()));
  return requested.flatMap((reviewer) =>
    reviewer?.__typename === "Team" &&
    watchedTeams.has(reviewer.combinedSlug.toLowerCase())
      ? [reviewer.combinedSlug]
      : reviewer?.__typename === "User" &&
          watchedMembers.has(reviewer.login.toLowerCase())
        ? [reviewer.login]
        : [],
  );
};

// Who each PR asks, and nothing else: the summary's CI counts cost GitHub seconds a page, so a
// summary is only fetched for the PRs that ask a watched team. Teams' names take read:org.
const REQUESTED_FIELDS = `
  number repository { owner { login } name }
  reviewRequests(first: 50) {
    nodes { requestedReviewer { __typename ... on User { login } ... on Team { combinedSlug } } }
  }
`;

type RawRequestedPull = {
  number: number;
  repository: { owner: { login: string }; name: string };
  reviewRequests: {
    nodes: Array<{ requestedReviewer: RequestedReviewer | null }>;
  };
};

/** Several PRs' summaries, 20 to a query */
const fetchPullSummaries = async (
  token: string,
  pulls: Array<{ owner: string; repo: string; number: number }>,
) => {
  const summaries: Array<PullSummary | null> = [];
  for (let i = 0; i < pulls.length; i += 20) {
    const batch = pulls.slice(i, i + 20);
    const data = await graphql<
      Record<string, { pullRequest: RawSummary | null } | null>
    >(
      token,
      `query { ${batch
        .map(
          (pull, j) =>
            `p${j}: repository(owner: ${JSON.stringify(pull.owner)}, name: ${JSON.stringify(pull.repo)}) { pullRequest(number: ${pull.number}) { ${SUMMARY_FIELDS} } }`,
        )
        .join("\n")} }`,
    );
    summaries.push(
      ...batch.map((_, j) => {
        const pull = data[`p${j}`]?.pullRequest;
        return pull ? toSummary(pull) : null;
      }),
    );
  }
  return summaries;
};

/**
 * Other people's open PRs whose review is asked of one of `teams` (org/slug) or `members`
 * (logins), with who of them is asked. Members count because GitHub's code review assignment
 * replaces a team's request by some of its members'. GitHub search would also match a member
 * through any other team of theirs, so this lists the repositories' open PRs and reads their
 * requests instead.
 */
export const fetchTeamReviewPulls = async (
  token: string,
  repos: Array<{ owner: string; name: string }>,
  teams: Array<string>,
  members: Array<string>,
) => {
  const matches: Array<{
    owner: string;
    repo: string;
    number: number;
    requestedFrom: Array<string>;
  }> = [];
  for (let i = 0; i < repos.length; i += 10) {
    const query = `is:pr is:open archived:false -author:@me ${repoQualifiers(repos.slice(i, i + 10))}`;
    let after: string | null = null;
    do {
      const data: {
        search: {
          pageInfo: { hasNextPage: boolean; endCursor: string | null };
          nodes: Array<RawRequestedPull | Record<string, never>>;
        };
      } = await graphql(
        token,
        `query($q: String!, $after: String) {
          search(query: $q, type: ISSUE, first: 100, after: $after) {
            pageInfo { hasNextPage endCursor }
            nodes { ... on PullRequest { ${REQUESTED_FIELDS} } }
          }
        }`,
        { q: query, after },
      );
      for (const pull of data.search.nodes.filter(
        (n): n is RawRequestedPull => "number" in n,
      )) {
        const requestedFrom = teamRequests(
          pull.reviewRequests.nodes.map((n) => n.requestedReviewer),
          teams,
          members,
        );
        if (requestedFrom.length)
          matches.push({
            owner: pull.repository.owner.login,
            repo: pull.repository.name,
            number: pull.number,
            requestedFrom,
          });
      }
      after = data.search.pageInfo.hasNextPage
        ? data.search.pageInfo.endCursor
        : null;
    } while (after);
  }
  const summaries = await fetchPullSummaries(token, matches);
  // A PR gone between the two queries is left out, as if it had been closed
  return matches.flatMap(({ requestedFrom }, i) => {
    const pull = summaries[i];
    return pull ? [{ pull, requestedFrom }] : [];
  });
};

const pullKey = (pull: PullSummary) =>
  `${pull.owner}/${pull.repo}#${pull.number}`.toLowerCase();

/**
 * The review requests to observe, with who of the watched teams each asks: the user's own
 * (requested, or reviewed already) come first, as a PR that asks the user is theirs to review
 * whoever else it asks. A PR the user reviewed stays quiet when first seen, team or not.
 */
export const withTeamRequests = (
  own: Array<{ pull: PullSummary; requested: boolean }>,
  team: Array<{ pull: PullSummary; requestedFrom: Array<string> }>,
) => {
  const teamRequests = new Map(
    team.map(({ pull, requestedFrom }) => [pullKey(pull), requestedFrom]),
  );
  const ownKeys = new Set(own.map(({ pull }) => pullKey(pull)));
  return [
    ...own.map(({ pull, requested }) => ({
      pull,
      requested,
      requestedFrom: requested ? [] : (teamRequests.get(pullKey(pull)) ?? []),
    })),
    ...team
      .filter(({ pull }) => !ownKeys.has(pullKey(pull)))
      .map(({ pull, requestedFrom }) => ({
        pull,
        requested: true,
        requestedFrom,
      })),
  ];
};

const FAILED = new Set([
  "FAILURE",
  "ERROR",
  "TIMED_OUT",
  "STARTUP_FAILURE",
  "ACTION_REQUIRED",
]);
const isBot = (login: string) => login.endsWith("[bot]");

export const failingChecks = (pull: PullSnapshot, ignored: Array<string>) =>
  pull.checks.filter((c) => FAILED.has(c.state) && !ignored.includes(c.name));

/** Threads whose last word isn't the user's */
export const pendingThreads = (pull: PullSnapshot, login: string) =>
  pull.threads.filter(
    (t) =>
      !t.isResolved &&
      t.comments.length > 0 &&
      t.comments.at(-1)!.author !== login,
  );

/** Conversation comments from humans since the user last spoke */
export const pendingComments = (pull: PullSnapshot, login: string) => {
  const lastOwn = pull.comments.findLastIndex((c) => c.author === login);
  return pull.comments
    .slice(lastOwn + 1)
    .filter((c) => c.author !== login && !isBot(c.author));
};

/** What needs doing on one of the user's PRs, and a hash of it to detect changes */
export const analyzeAuthored = (
  pull: PullSnapshot,
  login: string,
  ignoredChecks: Array<string>,
) => {
  const threads = pendingThreads(pull, login);
  const comments = pendingComments(pull, login);
  const failing = failingChecks(pull, ignoredChecks);
  const conflicting = pull.mergeable === "CONFLICTING";

  const reasons = [
    ...(threads.length
      ? [
          `${threads.length} unresolved review thread${threads.length > 1 ? "s" : ""}`,
        ]
      : []),
    ...(comments.length
      ? [`${comments.length} new comment${comments.length > 1 ? "s" : ""}`]
      : []),
    ...(failing.length
      ? [`CI failing: ${failing.map((c) => c.name).join(", ")}`]
      : []),
    ...(conflicting ? [`Merge conflicts with ${pull.baseRefName}`] : []),
  ];

  const fingerprint = toFingerprint({
    head: pull.headSha,
    threads: threads.map((t) => t.comments.at(-1)!.id),
    comments: comments.map((c) => c.id),
    failing: failing.map((c) => c.name),
    conflicting,
  });

  return { reasons, fingerprint, conflicting, actionable: reasons.length > 0 };
};

/** Someone else's PR: reviewed again on every push the user hasn't reviewed yet */
export const analyzeReview = (pull: PullSnapshot, login: string) => {
  // Snapshots stored before reviews were recorded have none until they're fetched again
  const reviewedHead = (pull.reviews ?? []).some(
    (r) =>
      r.author === login &&
      r.commitId === pull.headSha &&
      r.state !== "PENDING",
  );
  return {
    actionable: !reviewedHead,
    fingerprint: toFingerprint({ head: pull.headSha, reviewedHead }),
    reasons: reviewedHead ? [] : [`Review requested by ${pull.author}`],
  };
};

/** The user's latest review of the PR; reviews come oldest first, and a dismissed or pending one doesn't count */
export const lastReview = (pull: PullSnapshot, login: string) =>
  (pull.reviews ?? [])
    .filter(
      (r) =>
        r.author === login &&
        ["APPROVED", "CHANGES_REQUESTED", "COMMENTED"].includes(r.state),
    )
    .at(-1);

/** Reviewers whose latest verdict is an approval; a comment doesn't change a verdict, and a dismissed one no longer counts */
export const approvers = (pull: PullSnapshot) => {
  const verdicts = new Map(
    (pull.reviews ?? [])
      .filter((r) => r.state === "APPROVED" || r.state === "CHANGES_REQUESTED")
      .map((r) => [r.author, r.state]),
  );
  return [...verdicts.keys()].filter(
    (author) => verdicts.get(author) === "APPROVED",
  );
};

const PASSED = new Set(["SUCCESS", "NEUTRAL", "SKIPPED"]);

const checksPassed = (pull: PullSnapshot, ignoredChecks: Array<string>) =>
  pull.checks.every(
    (c) => PASSED.has(c.state) || ignoredChecks.includes(c.name),
  );

/**
 * The user's PR can be merged right now: GitHub says UNSTABLE rather than CLEAN when a
 * check that isn't required fails, which doesn't matter when the user ignores that check
 */
export const canMerge = (pull: PullSnapshot, ignoredChecks: Array<string>) =>
  !pull.isDraft &&
  (pull.mergeStateStatus === "CLEAN" ||
    (pull.mergeStateStatus === "UNSTABLE" &&
      checksPassed(pull, ignoredChecks)));

/**
 * The user's PR would be ready to merge but for an approving review, and nobody is asked
 * for one: green, conflict-free, and no review request pending (bots' don't count)
 */
export const needsReviewer = (
  pull: PullSnapshot,
  ignoredChecks: Array<string>,
) =>
  !pull.isDraft &&
  pull.reviewDecision === "REVIEW_REQUIRED" &&
  pull.mergeStateStatus === "BLOCKED" &&
  pull.mergeable === "MERGEABLE" &&
  pull.reviewRequests === 0 &&
  checksPassed(pull, ignoredChecks);

// A check run that isn't completed is PENDING; a status context is EXPECTED until it reports
const UNFINISHED = new Set(["PENDING", "EXPECTED"]);

export const ciRunning = (pull: PullSnapshot, ignoredChecks: Array<string>) =>
  pull.checks.some(
    (c) => UNFINISHED.has(c.state) && !ignoredChecks.includes(c.name),
  );

const hash = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);
