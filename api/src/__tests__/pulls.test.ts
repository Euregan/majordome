import { describe, expect, it } from "vitest";
import {
  analyzeAuthored,
  analyzeReview,
  approvers,
  canMerge,
  ciRunning,
  lastReview,
  needsReviewer,
  type PullSnapshot,
  teamRequests,
  versionOf,
  withTeamRequests,
} from "../github/pulls";

const comment = (
  id: string,
  author: string,
  createdAt = "2026-11-30T10:00:00Z",
) => ({ id, author, body: "…", createdAt, url: "" });

const pull = (overrides: Partial<PullSnapshot> = {}): PullSnapshot => ({
  number: 1,
  title: "PR",
  url: "",
  body: "",
  author: "me",
  isDraft: false,
  state: "OPEN",
  owner: "o",
  repo: "r",
  headRefName: "feature",
  baseRefName: "main",
  headSha: "abc",
  mergeable: "MERGEABLE",
  updatedAt: "2026-11-30T10:00:00Z",
  version: "v1",
  threads: [],
  comments: [],
  reviews: [],
  checks: [],
  ...overrides,
});

describe("analyzeAuthored", () => {
  it("has nothing to do on a quiet PR", () => {
    expect(analyzeAuthored(pull(), "me", []).actionable).toBe(false);
  });

  it("flags threads waiting on the user, not those they answered last", () => {
    const thread = (id: string, last: string) => ({
      id,
      isResolved: false,
      isOutdated: false,
      path: "a.ts",
      line: 1,
      diffHunk: null,
      comments: [comment(`${id}-1`, "alice"), comment(`${id}-2`, last)],
    });
    const analysis = analyzeAuthored(
      pull({ threads: [thread("t1", "alice"), thread("t2", "me")] }),
      "me",
      [],
    );
    expect(analysis.reasons).toEqual(["1 unresolved review thread"]);
  });

  it("flags human comments since the user's last one, ignoring bots", () => {
    const analysis = analyzeAuthored(
      pull({
        comments: [
          comment("c1", "alice"),
          comment("c2", "me"),
          comment("c3", "ci[bot]"),
          comment("c4", "bob"),
        ],
      }),
      "me",
      [],
    );
    expect(analysis.reasons).toEqual(["1 new comment"]);
  });

  it("flags failing checks and conflicts, and changes fingerprint when they change", () => {
    const failing = pull({
      checks: [{ name: "test", state: "FAILURE", url: null, jobId: 1 }],
      mergeable: "CONFLICTING",
    });
    const a = analyzeAuthored(failing, "me", []);
    expect(a.reasons).toEqual([
      "CI failing: test",
      "Merge conflicts with main",
    ]);
    expect(
      analyzeAuthored({ ...failing, headSha: "def" }, "me", []).fingerprint,
    ).not.toBe(a.fingerprint);
    expect(analyzeAuthored(failing, "me", []).fingerprint).toBe(a.fingerprint);
  });

  it("ignores pending checks", () => {
    expect(
      analyzeAuthored(
        pull({
          checks: [{ name: "test", state: "PENDING", url: null, jobId: null }],
        }),
        "me",
        [],
      ).actionable,
    ).toBe(false);
  });

  it("counts ignored checks as passing", () => {
    const checks = [
      { name: "e2e", state: "FAILURE", url: null, jobId: 1 },
      { name: "lint", state: "FAILURE", url: null, jobId: 2 },
    ];
    expect(analyzeAuthored(pull({ checks }), "me", ["e2e"]).reasons).toEqual([
      "CI failing: lint",
    ]);
    expect(
      analyzeAuthored(pull({ checks }), "me", ["e2e", "lint"]).actionable,
    ).toBe(false);
  });
});

describe("analyzeReview", () => {
  it("asks for a review of a head the user hasn't reviewed", () => {
    expect(analyzeReview(pull({ author: "alice" }), "me")).toMatchObject({
      actionable: true,
      reasons: ["Review requested by alice"],
    });
  });

  it("has nothing to do once the user reviewed the head outside Majordome, and wakes up on the next push", () => {
    const reviewed = pull({
      author: "alice",
      reviews: [{ author: "me", state: "APPROVED", commitId: "abc" }],
    });
    const pending = analyzeReview(pull({ author: "alice" }), "me");
    const done = analyzeReview(reviewed, "me");
    expect(done.actionable).toBe(false);
    expect(done.fingerprint).not.toBe(pending.fingerprint);
    expect(
      analyzeReview({ ...reviewed, headSha: "def" }, "me").actionable,
    ).toBe(true);
  });

  it("ignores other people's reviews and the user's pending one", () => {
    const reviews = [
      { author: "bob", state: "APPROVED", commitId: "abc" },
      { author: "me", state: "PENDING", commitId: "abc" },
    ];
    expect(analyzeReview(pull({ reviews }), "me").actionable).toBe(true);
  });
});

describe("lastReview", () => {
  it("is the user's latest review that still counts", () => {
    const reviews = [
      { author: "me", state: "CHANGES_REQUESTED", commitId: "aaa" },
      { author: "me", state: "APPROVED", commitId: "bbb" },
      { author: "bob", state: "COMMENTED", commitId: "ccc" },
      { author: "me", state: "DISMISSED", commitId: "ddd" },
      { author: "me", state: "PENDING", commitId: "eee" },
    ];
    expect(lastReview(pull({ reviews }), "me")).toEqual({
      author: "me",
      state: "APPROVED",
      commitId: "bbb",
    });
    expect(lastReview(pull(), "me")).toBeUndefined();
  });
});

describe("approvers", () => {
  it("are the reviewers whose latest verdict is a standing approval", () => {
    const reviews = [
      { author: "alice", state: "APPROVED", commitId: "aaa" },
      { author: "alice", state: "COMMENTED", commitId: "bbb" },
      { author: "bob", state: "APPROVED", commitId: "aaa" },
      { author: "bob", state: "CHANGES_REQUESTED", commitId: "bbb" },
      { author: "carol", state: "CHANGES_REQUESTED", commitId: "aaa" },
      { author: "carol", state: "APPROVED", commitId: "bbb" },
      { author: "dave", state: "DISMISSED", commitId: "aaa" },
      { author: "erin", state: "PENDING", commitId: "bbb" },
    ];
    expect(approvers(pull({ reviews }))).toEqual(["alice", "carol"]);
    expect(approvers(pull())).toEqual([]);
  });
});

describe("canMerge", () => {
  it("is a clean PR that isn't a draft", () => {
    expect(canMerge(pull({ mergeStateStatus: "CLEAN" }), [])).toBe(true);
    expect(
      canMerge(pull({ mergeStateStatus: "CLEAN", isDraft: true }), []),
    ).toBe(false);
    expect(canMerge(pull({ mergeStateStatus: "BLOCKED" }), [])).toBe(false);
  });

  it("is an unstable PR whose only unfinished or failing checks are ignored", () => {
    const checks = [
      { name: "test", state: "SUCCESS", url: null, jobId: 1 },
      { name: "deploy", state: "SKIPPED", url: null, jobId: 2 },
      { name: "pii-check", state: "FAILURE", url: null, jobId: 3 },
      { name: "checklist", state: "PENDING", url: null, jobId: 4 },
    ];
    const unstable = pull({ mergeStateStatus: "UNSTABLE", checks });
    expect(canMerge(unstable, ["pii-check", "checklist"])).toBe(true);
    expect(canMerge(unstable, ["pii-check"])).toBe(false);
    expect(canMerge(unstable, [])).toBe(false);
  });
});

describe("needsReviewer", () => {
  const checks = [
    { name: "test", state: "SUCCESS", url: null, jobId: 1 },
    { name: "pii-check", state: "FAILURE", url: null, jobId: 2 },
  ];
  const unreviewed = pull({
    mergeStateStatus: "BLOCKED",
    reviewDecision: "REVIEW_REQUIRED",
    reviewRequests: 0,
    checks,
  });

  it("is a green, conflict-free PR missing an approval, with no review requested", () => {
    expect(needsReviewer(unreviewed, ["pii-check"])).toBe(true);
    expect(
      needsReviewer({ ...unreviewed, reviewRequests: 1 }, ["pii-check"]),
    ).toBe(false);
  });

  it("isn't a PR blocked by anything else, or stored before review requests were", () => {
    expect(needsReviewer(unreviewed, [])).toBe(false);
    for (const overrides of [
      { isDraft: true },
      { mergeable: "CONFLICTING" },
      { mergeStateStatus: "BEHIND" },
      { reviewDecision: "CHANGES_REQUESTED" },
      { reviewRequests: undefined },
    ])
      expect(
        needsReviewer({ ...unreviewed, ...overrides }, ["pii-check"]),
      ).toBe(false);
  });
});

describe("ciRunning", () => {
  it("is a PR with an unfinished check that isn't ignored", () => {
    const checks = [
      { name: "test", state: "SUCCESS", url: null, jobId: 1 },
      { name: "lint", state: "FAILURE", url: null, jobId: 2 },
      { name: "deploy", state: "PENDING", url: null, jobId: 3 },
      { name: "ci/legacy", state: "EXPECTED", url: null, jobId: null },
    ];
    expect(ciRunning(pull({ checks }), [])).toBe(true);
    expect(ciRunning(pull({ checks }), ["deploy"])).toBe(true);
    expect(ciRunning(pull({ checks }), ["deploy", "ci/legacy"])).toBe(false);
    expect(ciRunning(pull({ checks: checks.slice(0, 2) }), [])).toBe(false);
    expect(ciRunning(pull(), [])).toBe(false);
  });
});

describe("versionOf", () => {
  const summary = (counts: Record<string, number>) => ({
    updatedAt: "2026-11-30T10:00:00Z",
    headRefOid: "abc",
    reviewDecision: null,
    reviewRequests: { totalCount: 0 },
    isDraft: false,
    state: "OPEN",
    commits: {
      nodes: [
        {
          commit: {
            statusCheckRollup: {
              contexts: {
                checkRunCountsByState: Object.entries(counts).map(
                  ([state, count]) => ({ state, count }),
                ),
                statusContextCountsByState: [],
              },
            },
          },
        },
      ],
    },
  });

  it("moves when a check finishes after another one failed", () => {
    const running = summary({ FAILURE: 1, IN_PROGRESS: 2, SUCCESS: 5 });
    expect(versionOf(running)).toBe(
      versionOf(summary({ FAILURE: 1, IN_PROGRESS: 2, SUCCESS: 5 })),
    );
    expect(versionOf(running)).not.toBe(
      versionOf(summary({ FAILURE: 1, IN_PROGRESS: 0, SUCCESS: 7 })),
    );
  });
});

describe("teamRequests", () => {
  const user = (login: string) => ({ __typename: "User" as const, login });
  const team = (combinedSlug: string) => ({
    __typename: "Team" as const,
    combinedSlug,
  });

  it("names the watched teams and members asked, as GitHub spells them", () => {
    expect(
      teamRequests(
        [team("Acme/Backend"), user("Bob"), user("carol"), null],
        ["acme/backend"],
        ["bob"],
      ),
    ).toEqual(["Acme/Backend", "Bob"]);
  });

  it("ignores other teams, other people and bots", () => {
    expect(
      teamRequests(
        [team("acme/frontend"), user("dave"), { __typename: "Bot" as const }],
        ["acme/backend"],
        ["bob"],
      ),
    ).toEqual([]);
  });
});

describe("withTeamRequests", () => {
  const summary = (number: number) => ({
    owner: "o",
    repo: "r",
    number,
    state: "OPEN",
    mergeable: "MERGEABLE",
    mergeStateStatus: "BLOCKED",
    version: "v1",
  });

  it("keeps the user's own requests theirs, and adds the teams' others", () => {
    const merged = withTeamRequests(
      [
        { pull: summary(1), requested: true },
        { pull: summary(2), requested: false },
      ],
      [
        { pull: summary(1), requestedFrom: ["bob"] },
        { pull: summary(2), requestedFrom: ["acme/backend"] },
        { pull: summary(3), requestedFrom: ["carol"] },
      ],
    );
    expect(
      merged.map(({ pull, requested, requestedFrom }) => ({
        number: pull.number,
        requested,
        requestedFrom,
      })),
    ).toEqual([
      { number: 1, requested: true, requestedFrom: [] },
      // Reviewed already: stays quiet when first seen, but says who is asked now
      { number: 2, requested: false, requestedFrom: ["acme/backend"] },
      { number: 3, requested: true, requestedFrom: ["carol"] },
    ]);
  });
});
