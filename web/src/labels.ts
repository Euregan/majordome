export const KIND_LABELS = {
  AUTHORED_PR: "Update my PR",
  REVIEW_REQUEST: "Review a PR",
  TRIAGE_ISSUE: "New PR from triage",
} as const;

export const DISPLAY_KIND_LABELS = {
  ...KIND_LABELS,
  // Display only: a Linear issue the user added by hand rather than one from the triage queue
  MANUAL_ISSUE: "New PR from Linear",
};

export type DisplayKind = keyof typeof DISPLAY_KIND_LABELS;

export const displayKind = (item: {
  kind: keyof typeof KIND_LABELS;
  manual: boolean;
}): DisplayKind =>
  item.kind === "TRIAGE_ISSUE" && item.manual ? "MANUAL_ISSUE" : item.kind;

export const STATUS_LABELS = {
  WATCHING: "Watching",
  QUEUED: "Queued",
  RUNNING: "Claude is working",
  READY: "Ready for review",
  APPLYING: "Applying",
  DONE: "Done",
  FAILED: "Failed",
  DISMISSED: "Dismissed",
  CLOSED: "Closed",
  // Display only: one of your PRs with nothing for Claude to do, waiting on its CI
  CI_RUNNING: "CI running",
  // Display only: one of your PRs that only lacks an approval, with nobody asked to review it
  NO_REVIEWER: "No reviewer",
  // Display only: one of your PRs with nothing for Claude to do, waiting on reviewers
  WAITING_APPROVAL: "Waiting for approval",
} as const;

import { theme } from "./theme.css";

export const STATUS_COLORS: Record<keyof typeof STATUS_LABELS, string> = {
  WATCHING: theme.color.foreground.subtle,
  QUEUED: theme.color.foreground.warning,
  RUNNING: theme.color.foreground.active,
  READY: theme.color.foreground.positive,
  APPLYING: theme.color.foreground.active,
  DONE: theme.color.foreground.subtle,
  FAILED: theme.color.foreground.negative,
  DISMISSED: theme.color.foreground.subtle,
  CLOSED: theme.color.foreground.subtle,
  CI_RUNNING: theme.color.foreground.active,
  NO_REVIEWER: theme.color.foreground.warning,
  WAITING_APPROVAL: theme.color.foreground.warning,
};

export type DisplayStatus = keyof typeof STATUS_LABELS;

/**
 * The workflow status, except your idle PRs whose CI is still running, and those GitHub says
 * still need an approving review. Reviewers tend to wait for CI, so running CI comes first.
 * Those nobody is asked to review wait on the user to pick a reviewer.
 * An idle PR with changes requested has nothing left for Claude to do: it's waiting on the
 * reviewer to approve the new commits.
 */
export const displayStatus = (item: {
  kind: keyof typeof KIND_LABELS;
  status: Exclude<
    DisplayStatus,
    "CI_RUNNING" | "NO_REVIEWER" | "WAITING_APPROVAL"
  >;
  reviewDecision: string | null;
  canMerge: boolean;
  needsReviewer: boolean;
  ciRunning: boolean;
}): DisplayStatus => {
  if (
    item.kind !== "AUTHORED_PR" ||
    !["WATCHING", "DISMISSED", "DONE"].includes(item.status) ||
    item.canMerge
  )
    return item.status;
  if (item.ciRunning) return "CI_RUNNING";
  if (item.needsReviewer) return "NO_REVIEWER";
  if (
    item.reviewDecision === "REVIEW_REQUIRED" ||
    item.reviewDecision === "CHANGES_REQUESTED"
  )
    return "WAITING_APPROVAL";
  return item.status;
};

const MY_REVIEWS: Record<string, { label: string; color: string }> = {
  APPROVED: { label: "You approved", color: theme.color.foreground.positive },
  CHANGES_REQUESTED: {
    label: "You asked for changes",
    color: theme.color.foreground.negative,
  },
  COMMENTED: { label: "You commented", color: theme.color.foreground.subtle },
};

const REVIEW_DECISIONS: Record<string, { label: string; color: string }> = {
  APPROVED: { label: "Approved", color: theme.color.foreground.positive },
  CHANGES_REQUESTED: {
    label: "Changes requested",
    color: theme.color.foreground.negative,
  },
};

/**
 * The status badge: idle PRs say where the review stands rather than just "Watching".
 * A busy review keeps the user's previous review aside, so a re-review is obvious.
 */
export const statusBadge = (
  item: Parameters<typeof displayStatus>[0] & { myReview: string | null },
) => {
  const status = displayStatus(item);
  const idle =
    status === "WATCHING" || status === "DISMISSED" || status === "DONE";
  const myReview =
    item.kind === "REVIEW_REQUEST" && item.myReview
      ? MY_REVIEWS[item.myReview]
      : undefined;
  const review = !idle
    ? undefined
    : item.kind === "REVIEW_REQUEST"
      ? myReview || {
          label: "Not reviewed yet",
          color: theme.color.foreground.warning,
        }
      : item.kind === "AUTHORED_PR" && item.reviewDecision
        ? REVIEW_DECISIONS[item.reviewDecision]
        : undefined;
  return {
    status,
    label: review?.label ?? STATUS_LABELS[status],
    color: review?.color ?? STATUS_COLORS[status],
    previousReview: idle ? undefined : myReview,
  };
};

export const plural = (count: number, one: string, many: string) =>
  `${count} ${count === 1 ? one : many}`;

// A review without a verdict is a plain comment: only the verdicts are worth a word
const VERDICTS = {
  APPROVE: "Approves",
  REQUEST_CHANGES: "Requests changes",
  COMMENT: "",
};

/** A drafted review in a few words, e.g. "Approves, 2 comments"; empty for a review with neither */
export const reviewSize = (
  event: keyof typeof VERDICTS | null,
  comments: number,
) =>
  [
    event && VERDICTS[event],
    comments > 0 && plural(comments, "comment", "comments"),
  ]
    .filter(Boolean)
    .join(", ");

const COMPACT = new Intl.NumberFormat("en", {
  notation: "compact",
  maximumFractionDigits: 1,
});

/** 1118 as 1.1k: line counts read at a glance, the exact ones are a hover away */
export const compactNumber = (value: number) =>
  COMPACT.format(value).toLowerCase();

export const timeAgo = (date: Date) => {
  const seconds = Math.round((Date.now() - date.getTime()) / 1000);
  if (seconds < 60) return "just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} h ago`;
  return `${Math.floor(seconds / 86400)} d ago`;
};

/** What approving does, in one line */
export const outcome = (item: {
  kind: keyof typeof KIND_LABELS;
  number?: number | null;
  identifier?: string | null;
  branch?: string | null;
}) => {
  if (item.kind === "AUTHORED_PR")
    return `Approving pushes to your existing PR #${item.number} (${item.branch}) and posts your replies.`;
  if (item.kind === "REVIEW_REQUEST")
    return `Approving submits your review on #${item.number}. No code is pushed.`;
  return `Approving opens a new PR for ${item.identifier} from branch ${item.branch}.`;
};
