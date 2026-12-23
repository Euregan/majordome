import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { db } from "../database";
import type {
  Repository,
  Run,
  WorkItem,
  WorkItemKind,
} from "../generated/prisma";
import { getJobLog } from "../github/client";
import { git } from "../git";
import {
  failingChecks,
  lastReview,
  pendingComments,
  pendingThreads,
  type Comment,
  type PullSnapshot,
} from "../github/pulls";
import type { IssueSnapshot } from "../linear/client";
import { contextDir, worktreeDir } from "../paths";
import { ownComments, postedComments, toProposal } from "../proposal";

const quote = (text: string) =>
  text
    .trim()
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n");

const pullMarkdown = (pull: PullSnapshot, ignoredChecks: Array<string>) =>
  [
    `# PR #${pull.number}: ${pull.title}`,
    `${pull.url} by @${pull.author}, ${pull.headRefName} → ${pull.baseRefName}`,
    "",
    pull.body.trim() || "(no description)",
    "",
    "## Review threads",
    ...pull.threads.flatMap((t) => [
      "",
      `### Thread ${t.id} on ${t.path}${t.line ? `:${t.line}` : ""}${t.isResolved ? " (resolved)" : ""}${t.isOutdated ? " (outdated)" : ""}`,
      ...t.comments.map(
        (c) => `@${c.author} (${c.createdAt}):\n${quote(c.body)}`,
      ),
    ]),
    "",
    "## Conversation",
    ...pull.comments.map(
      (c) => `\n@${c.author} (${c.createdAt}):\n${quote(c.body)}`,
    ),
    "",
    "## Checks",
    ...pull.checks.map(
      (c) =>
        `- ${c.name}: ${c.state}${ignoredChecks.includes(c.name) ? " (ignored: treat it as passing)" : ""}${c.url ? ` (${c.url})` : ""}`,
    ),
  ].join("\n");

const issueMarkdown = (issue: IssueSnapshot) =>
  [
    `# ${issue.identifier}: ${issue.title}`,
    `${issue.url}, priority: ${issue.priority}${issue.labels.length ? `, labels: ${issue.labels.join(", ")}` : ""}`,
    "",
    issue.description.trim() || "(no description)",
    ...(issue.attachments.length
      ? [
          "",
          "## Attachments",
          ...issue.attachments.map((a) => `- ${a.title}: ${a.url}`),
        ]
      : []),
    "",
    "## Comments",
    ...issue.comments.map(
      (c) => `\n${c.author} (${c.createdAt}):\n${quote(c.body)}`,
    ),
  ].join("\n");

/** Guidelines for this kind of work and repository, global ones first */
export const guidelinesFor = async (
  kind: WorkItemKind,
  repositoryId: string,
) => {
  const guidelines = await db.guideline.findMany({
    where: {
      enabled: true,
      AND: [
        { OR: [{ kind: null }, { kind }] },
        { OR: [{ repositoryId: null }, { repositoryId }] },
      ],
    },
    orderBy: [
      { repositoryId: { sort: "asc", nulls: "first" } },
      { createdAt: "asc" },
    ],
  });
  if (guidelines.length === 0) return "";
  return [
    "# The user's guidelines",
    "Follow these guidelines from the user. They take precedence over your defaults.",
    ...guidelines.map((g) => `\n## ${g.title} [${g.id}]\n${g.body.trim()}`),
  ].join("\n");
};

export const BASE_RULES = `
# Working for Majordome
You run unattended inside Majordome, a local app that watches the user's GitHub pull requests and Linear triage queue.
Nobody answers questions while you work: make reasonable decisions and explain them in your summary.
The user reviews everything you produce in Majordome's web app before anything is published.

Hard rules:
- Never commit, stage, stash, push, reset, rebase, merge or switch branches. Leave your changes as uncommitted edits in the working tree; Majordome stages and commits them in the user's name once they approve.
- Never post anything to GitHub or Linear yourself. Replies and reviews go in your final structured output.
- Keep changes focused on the task. Run the project's tests, linters or type checks for what you touched when that's practical.
- Write replies and review comments as the user would: in the first person, concise, no mention of being an AI or of Majordome.

# The user's guidelines, and learning new ones
Each of the user's guidelines, when there are any below, has an id in brackets after its title.
- In guidelineIds, give the ids of the guidelines that changed what you wrote or did: on the reply or inline comment a guideline shaped, or on the proposal itself for anything else. Leave out the guidelines you only read. The user follows these ids from a comment they disagree with to the guideline to fix, so be accurate.
- In rules, propose guidelines from the user's feedback. Feedback is what the user tells you about your work: a request to revise, a message in a discussion, their reason for removing a comment. A first run has none: return an empty list.
  Propose a rule only when the feedback is a durable preference, one that would change how you handle other pull requests or issues. Feedback that only makes sense for this one is not a rule.
  Write the rule for a future run that knows nothing about this work: a general instruction, with the reason when the user gave one, and no reference to this pull request or issue. Give it a title of a few words.
  When one of the user's guidelines already covers the subject, return its id with its full new text instead of a new rule, keeping what still holds in it. The user sees the old and new text and decides.
  Set everyRepository only for a preference that is not about this codebase, and everyKind only for one that applies beyond this kind of work (reviewing others' pull requests, updating the user's own, fixing issues).
`.trim();

type Schema = Record<string, unknown>;

const guidelineIds = {
  type: "array",
  items: { type: "string" },
  description: "Ids of the user's guidelines that shaped this",
};

const rules = {
  type: "array",
  description:
    "Rules to propose from the user's feedback; empty when there is no feedback or none of it is a durable preference",
  items: {
    type: "object",
    additionalProperties: false,
    required: ["guidelineId", "title", "body", "everyRepository", "everyKind"],
    properties: {
      guidelineId: {
        type: ["string", "null"],
        description:
          "Id of the existing guideline this rewrites, or null for a new one",
      },
      title: { type: "string" },
      body: {
        type: "string",
        description: "The full text of the guideline (markdown)",
      },
      everyRepository: { type: "boolean" },
      everyKind: { type: "boolean" },
    },
  },
};

const replyFields = {
  context: {
    type: "string",
    description: "Short quote of what this reply answers",
  },
  body: { type: "string", description: "The reply, in markdown" },
  resolve: {
    type: "boolean",
    description:
      "Resolve the thread after replying: when the feedback is fully addressed, and always when you dismiss it",
  },
  outcome: {
    type: "string",
    enum: ["FIXED", "ANSWERED", "DISMISSED"],
    description:
      "FIXED: you changed the code to address it. ANSWERED: it called for an answer, not a code change. DISMISSED: you are not acting on it (you disagree, or it's out of scope), and the reply says why",
  },
};

const replySchema: Schema = {
  type: "object",
  additionalProperties: false,
  required: [
    "threadId",
    "context",
    "body",
    "resolve",
    "outcome",
    "guidelineIds",
  ],
  properties: {
    threadId: {
      type: ["string", "null"],
      description:
        "Review thread id (PRRT_...) to reply to, or null for a top-level PR comment",
    },
    ...replyFields,
    guidelineIds,
  },
};

const reviewCommentFields = {
  path: { type: "string" },
  line: {
    type: "integer",
    description:
      "Line number in the new version of the file; must be part of the PR's diff",
  },
  body: { type: "string" },
  guidelineIds,
};

export const OUTPUT_SCHEMAS: Record<WorkItemKind, Schema> = {
  AUTHORED_PR: {
    type: "object",
    additionalProperties: false,
    required: ["summary", "commitMessage", "replies", "guidelineIds", "rules"],
    properties: {
      guidelineIds,
      rules,
      summary: {
        type: "string",
        description: "What you did and why, for the user (markdown)",
      },
      commitMessage: {
        type: ["string", "null"],
        description:
          "Commit message for your changes, or null if you changed nothing",
      },
      replies: { type: "array", items: replySchema },
    },
  },
  REVIEW_REQUEST: {
    type: "object",
    additionalProperties: false,
    required: [
      "summary",
      "reviewEvent",
      "reviewBody",
      "reviewComments",
      "guidelineIds",
      "rules",
    ],
    properties: {
      guidelineIds,
      rules,
      summary: {
        type: "string",
        description:
          "Your assessment for the user, including anything you are unsure about (markdown)",
      },
      reviewEvent: {
        type: "string",
        enum: ["COMMENT", "APPROVE", "REQUEST_CHANGES"],
      },
      reviewBody: {
        type: "string",
        description: "The review's top-level comment",
      },
      reviewComments: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["path", "line", "body", "guidelineIds"],
          properties: reviewCommentFields,
        },
      },
    },
  },
  TRIAGE_ISSUE: {
    type: "object",
    additionalProperties: false,
    required: [
      "summary",
      "commitMessage",
      "prTitle",
      "prBody",
      "guidelineIds",
      "rules",
    ],
    properties: {
      guidelineIds,
      rules,
      summary: {
        type: "string",
        description:
          "Root cause, the fix, and how confident you are (markdown)",
      },
      commitMessage: {
        type: ["string", "null"],
        description: "Commit message, or null if you made no change",
      },
      prTitle: { type: "string" },
      prBody: {
        type: "string",
        description: "Pull request description (markdown)",
      },
    },
  },
};

export const DISCUSSION_SCHEMA: Schema = {
  type: "object",
  additionalProperties: false,
  required: [
    "answer",
    "replies",
    "conversationReplies",
    "commitMessage",
    "rules",
  ],
  properties: {
    rules,
    answer: {
      type: "string",
      description:
        "Your answer to the user, for them only: what you think, and what you changed (markdown)",
    },
    replies: {
      type: "array",
      description:
        "The replies to review threads that should change, each replacing the one planned for its thread. Leave out the ones that stay as they are.",
      items: {
        ...replySchema,
        properties: {
          ...replyFields,
          threadId: {
            type: "string",
            description: "Review thread id (PRRT_...) to reply to",
          },
        },
      },
    },
    conversationReplies: {
      type: ["array", "null"],
      description:
        "When the discussion changes your top-level replies in the PR conversation: all of them as they should now be posted, replacing the planned ones (empty to post none). Null keeps them as they are.",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["context", "body", "outcome", "guidelineIds"],
        properties: {
          context: replyFields.context,
          body: replyFields.body,
          outcome: replyFields.outcome,
          guidelineIds,
        },
      },
    },
    commitMessage: {
      type: ["string", "null"],
      description:
        "The commit message for all the changes in the working tree, when yours call for a new one; null keeps the current one",
    },
  },
};

/** The output of a discussion about an inline comment of the review Claude proposed */
export const REVIEW_DISCUSSION_SCHEMA: Schema = {
  type: "object",
  additionalProperties: false,
  required: ["answer", "reviewComments", "reviewEvent", "reviewBody", "rules"],
  properties: {
    answer: {
      type: "string",
      description:
        "Your answer to the user, for them only: what you think, and what you changed in the review (markdown)",
    },
    reviewComments: {
      type: "array",
      description:
        "The inline comments that should change, each replacing the one with its id, and the ones to add. Leave out the ones that stay as they are.",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "path", "line", "body", "guidelineIds"],
        properties: {
          id: {
            type: ["string", "null"],
            description:
              "Id of the comment to replace, or null to add one. An empty body drops the comment.",
          },
          ...reviewCommentFields,
        },
      },
    },
    reviewEvent: {
      type: ["string", "null"],
      enum: ["COMMENT", "APPROVE", "REQUEST_CHANGES", null],
      description: "The new verdict, or null to keep the current one",
    },
    reviewBody: {
      type: ["string", "null"],
      description: "The new top-level comment, or null to keep the current one",
    },
    rules,
  },
};

/** The output of the runs that only turn what the user did to the review (a comment removed, comments of their own) into rules */
export const REMOVAL_SCHEMA: Schema = {
  type: "object",
  additionalProperties: false,
  required: ["answer", "rules"],
  properties: {
    answer: {
      type: "string",
      description:
        "One or two sentences for the user: the rules you propose, or why there is none to propose",
    },
    rules,
  },
};

/** The output of a discussion about a rule Claude proposed */
export const RULE_DISCUSSION_SCHEMA: Schema = {
  type: "object",
  additionalProperties: false,
  required: ["answer", "rules"],
  properties: {
    answer: {
      type: "string",
      description:
        "Your answer to the user, for them only: what you think, and what you changed in the rule (markdown)",
    },
    rules: {
      ...rules,
      description:
        "The rule as you now propose it, when the discussion changes it; several only when the user wants it split, the first one taking its place. Empty keeps it as it is",
    },
  },
};

type ItemWithRepo = WorkItem & { repository: Repository };

const reviewComment = (item: ItemWithRepo, commentId: string | null) => {
  const comment = toProposal(item.proposal).reviewComments.find(
    (c) => c.id === commentId,
  );
  if (!comment)
    throw new Error("This comment is no longer part of the proposed review");
  return comment;
};

/** The user's message about an inline comment of the review Claude proposed, sent in the session that prepared it */
export const reviewDiscussionTask = (item: ItemWithRepo, run: Run) => {
  const proposal = toProposal(item.proposal);
  const comment = reviewComment(item, run.commentId);
  return [
    `The user wants to discuss this inline comment of the review you proposed, on ${comment.path}:${comment.line} (id ${comment.id}):`,
    quote(comment.body),
    "",
    `The review as it will be submitted (the user may have edited or removed some of what you wrote): ${proposal.reviewEvent ?? "COMMENT"}, with this top-level comment:`,
    quote(proposal.reviewBody?.trim() || "(none)"),
    "and these inline comments:",
    ...postedComments(proposal).map(
      (c) =>
        `\n${c.id} on ${c.path}:${c.line}${c.mine ? " (written by the user)" : ""}:\n${quote(c.body)}`,
    ),
    "",
    "The user's message:",
    (run.feedback ?? "").trim(),
    "",
    "Answer them, and return what should change in the review. If you need more from the user, ask in your answer: they can write back.",
    "Do not modify any file.",
  ].join("\n");
};

/** The user's reason for removing an inline comment from the review Claude proposed */
export const removalTask = (item: ItemWithRepo, run: Run) => {
  const comment = reviewComment(item, run.commentId);
  return [
    `The user removed this inline comment from the review you proposed, on ${comment.path}:${comment.line}:`,
    quote(comment.body),
    "",
    "Their reason:",
    (run.feedback ?? "").trim(),
    "",
    "The comment is gone and the review is theirs to finish: investigate nothing and change nothing.",
    "Only decide whether their reason is a durable preference, and return the rule to propose if it is.",
  ].join("\n");
};

/** The inline comments the user added themselves to the review Claude proposed, once it is submitted */
export const ownCommentsTask = (item: ItemWithRepo) =>
  [
    "The user submitted the review. They wrote these inline comments themselves, on top of what you proposed:",
    ...ownComments(toProposal(item.proposal)).map(
      (c) =>
        `\n${c.path}:${c.line}${c.deleted ? " (a line the PR removes)" : ""}:\n${quote(c.body)}`,
    ),
    "",
    "The review is posted: change nothing. You may read the code they point at to understand them.",
    "Each is something you did not raise. Decide which of them show what the user wants caught in every review like this one, not a one-off remark about this PR, and return the rules to propose.",
    "Check the guidelines you already have first: rewrite the one that should have made you raise it rather than adding a near duplicate.",
  ].join("\n");

const WORK: Record<WorkItemKind, string> = {
  AUTHORED_PR: "updating the user's own pull requests",
  REVIEW_REQUEST: "reviewing other people's pull requests",
  TRIAGE_ISSUE: "fixing triaged issues",
};

/**
 * The user's message about a rule Claude proposed. A rule can be discussed after the item's
 * worktree and session are gone, so each message comes with what led to the rule and the discussion so far.
 */
export const ruleDiscussionTask = async (
  item: ItemWithRepo,
  run: Run,
  proposalId: string,
) => {
  const proposal = await db.guidelineProposal.findUnique({
    where: { id: proposalId },
    include: {
      guideline: true,
      repository: true,
      run: true,
      discussion: {
        where: { status: "SUCCEEDED", id: { not: run.id } },
        orderBy: { startedAt: "asc" },
      },
    },
  });
  if (!proposal) throw new Error("This rule was saved or dismissed");
  const scope = `It applies to ${proposal.kind ? WORK[proposal.kind] : "every kind of work"}, in ${proposal.repository ? `${proposal.repository.owner}/${proposal.repository.name}` : "every repository"}.`;
  return [
    `You proposed a rule to the user from their feedback on your work on "${item.title}" (${item.url}). Their feedback:`,
    quote(proposal.run.feedback ?? ""),
    "",
    proposal.guideline
      ? `It rewrites their guideline "${proposal.guideline.title}" [${proposal.guideline.id}], which says now:\n${quote(proposal.guideline.body)}\n\nas:`
      : "It adds this guideline:",
    `## ${proposal.title}`,
    proposal.body.trim(),
    "",
    proposal.guideline
      ? `${scope} A rewrite keeps the guideline's scope: only the user can change it.`
      : scope,
    ...(proposal.discussion.length
      ? [
          "",
          "Your discussion about it so far:",
          ...proposal.discussion.flatMap((turn) => [
            "",
            "The user:",
            quote(turn.feedback ?? ""),
            "You:",
            quote(turn.answer ?? ""),
          ]),
        ]
      : []),
    "",
    "The user's message:",
    (run.feedback ?? "").trim(),
    "",
    "Answer them. If you need more from them, ask in your answer: they can write back.",
    "When the discussion changes the rule, return it as you now propose it, in full, as you would propose a rule from their feedback. Leave rules empty to keep it as it is. Saving or dismissing it is up to the user.",
    "Do not modify any file.",
  ].join("\n");
};

const threadLocation = (thread: { path: string; line: number | null }) =>
  `${thread.path}${thread.line ? `:${thread.line}` : ""}`;

const pullComment = (comment: Comment) =>
  `\n@${comment.author} (${comment.createdAt}):\n${quote(comment.body)}`;

/** What the user's message in a discussion about their PR is about */
const discussionSubject = (pull: PullSnapshot, run: Run) => {
  if (run.threadId) {
    const thread = pull.threads.find((t) => t.id === run.threadId);
    return [
      `The user wants to discuss review thread ${run.threadId}${thread ? ` on ${threadLocation(thread)}` : ""} with you. The thread as it is now:`,
      ...(thread?.comments ?? []).map(pullComment),
    ];
  }
  if (run.conversationCommentId) {
    const comment = pull.comments.find(
      (c) => c.id === run.conversationCommentId,
    );
    return [
      "The user wants to discuss this comment in the PR conversation with you:",
      ...(comment ? [pullComment(comment)] : []),
    ];
  }
  if (run.hunk)
    return [
      `The user wants to discuss your changes to ${run.path} with you, this hunk in particular:`,
      "```diff",
      run.hunk.trimEnd(),
      "```",
    ];
  return [
    `The user is following up on your discussion about your changes to ${run.path}.`,
  ];
};

/**
 * One message of the user's discussion about a review thread, a conversation comment or the
 * changes to a file, sent in the session that prepared the proposal
 */
export const discussionTask = (item: ItemWithRepo, run: Run) => {
  const pull = item.snapshot as unknown as PullSnapshot;
  const planned = toProposal(item.proposal).replies;
  const replies = planned.flatMap((reply) => {
    const replied = pull.threads.find((t) => t.id === reply.threadId);
    return replied
      ? [`\n${replied.id} on ${threadLocation(replied)}:\n${quote(reply.body)}`]
      : [];
  });
  const conversationReplies = planned
    .filter((reply) => reply.threadId === null)
    .map((reply) => `\nAnswering "${reply.context}":\n${quote(reply.body)}`);
  return [
    ...discussionSubject(pull, run),
    "",
    replies.length
      ? `The replies to review threads that will be posted (the user may have edited yours):\n${replies.join("\n")}`
      : "No reply to a review thread is planned.",
    "",
    conversationReplies.length
      ? `Your top-level replies in the PR conversation that will be posted (the user may have edited them):\n${conversationReplies.join("\n")}`
      : "No top-level reply in the PR conversation is planned.",
    "",
    "The user's message:",
    (run.feedback ?? "").trim(),
    "",
    "Answer them. Change the code if the discussion calls for it, and return the replies that should change. If you need more from the user, ask in your answer: they can write back.",
    "The working tree holds your changes, plus whatever the user edited or discarded since: keep their edits.",
  ].join("\n");
};

const REVIEW_STATES: Record<string, string> = {
  APPROVED: "approved",
  CHANGES_REQUESTED: "requested changes",
  COMMENTED: "commented",
};

/**
 * Writes the item's context (PR threads, CI logs, issue) next to the worktree
 * and returns the task prompt.
 */
export const buildTask = async (
  item: ItemWithRepo,
  login: string,
  token: string | null,
  conflicts: Array<string>,
) => {
  const dir = contextDir(item.id);
  await mkdir(dir, { recursive: true });
  const repo = `${item.repository.owner}/${item.repository.name}`;

  if (item.kind === "TRIAGE_ISSUE") {
    const issue = item.snapshot as unknown as IssueSnapshot;
    await writeFile(path.join(dir, "issue.md"), issueMarkdown(issue));
    return [
      item.manual
        ? `The user asked you to work on a Linear issue: ${issue.identifier} "${issue.title}".`
        : `A new issue landed in the triage queue of the user's team: ${issue.identifier} "${issue.title}".`,
      `The issue, its comments and attachments are in ${path.join(dir, "issue.md")}. The working directory is ${repo}, on a fresh branch from ${item.repository.defaultBranch}.`,
      "",
      "Investigate it and prepare a fix:",
      "1. Find the root cause in the code. If the issue is not a bug in this repository, or you can't find the cause with confidence, change nothing and explain what you found and what you would need.",
      "2. Make the smallest correct fix, with a test when the project has tests for that area.",
      "3. Return a commit message, and a pull request title and description that explain the cause and the fix.",
    ].join("\n");
  }

  const pull = item.snapshot as unknown as PullSnapshot;
  await writeFile(
    path.join(dir, "pr.md"),
    pullMarkdown(pull, item.repository.ignoredChecks),
  );

  if (item.kind === "REVIEW_REQUEST") {
    const previous = lastReview(pull, login);
    // A rebase or force-push drops the reviewed commit from the branch, and diffing from it would show the base's changes too
    const since =
      previous?.commitId &&
      previous.commitId !== pull.headSha &&
      (await git(
        worktreeDir(item.id),
        ["merge-base", "--is-ancestor", previous.commitId, "HEAD"],
        { allowFailure: true },
      )) !== null
        ? previous.commitId
        : null;
    return [
      item.requestedFrom.length > 0
        ? `@${pull.author} asked ${item.requestedFrom.map((who) => `@${who}`).join(", ")} to review PR #${pull.number} "${pull.title}" in ${repo}. The user (@${login}) isn't asked, but follows the review requests of their GitHub team and reviews it too.`
        : `@${pull.author} asked the user (@${login}) to review PR #${pull.number} "${pull.title}" in ${repo}.`,
      `The PR's description, existing review threads and checks are in ${path.join(dir, "pr.md")}.`,
      `The working directory is the PR's head (${pull.headSha}). See the changes with \`git diff origin/${pull.baseRefName}...HEAD\`.`,
      ...(previous
        ? [
            `The user already reviewed this PR (${REVIEW_STATES[previous.state]}${previous.commitId ? ` at ${previous.commitId.slice(0, 7)}` : ""}). Check whether the author addressed their earlier threads and review comments.`,
          ]
        : []),
      ...(since
        ? [
            `Focus on what changed since then: \`git diff ${since}..HEAD\`. Use the full diff for context.`,
          ]
        : []),
      "",
      "Review it as a careful senior engineer: correctness, edge cases, security, tests, readability, consistency with the codebase.",
      "Read the surrounding code, not just the diff. Don't repeat points already raised in existing threads.",
      "Do not modify any file.",
      "Return inline comments on lines that are part of the diff, a top-level review comment, and the review event you recommend (APPROVE only when you found nothing blocking).",
    ].join("\n");
  }

  // AUTHORED_PR
  const threads = pendingThreads(pull, login);
  const comments = pendingComments(pull, login);
  const failing = failingChecks(pull, item.repository.ignoredChecks);
  const ciDir = path.join(dir, "ci");
  const logs: Array<string> = [];
  for (const check of failing) {
    if (!token || !check.jobId) continue;
    const log = await getJobLog(
      token,
      item.repository.owner,
      item.repository.name,
      check.jobId,
    );
    if (!log) continue;
    await mkdir(ciDir, { recursive: true });
    const file = path.join(
      ciDir,
      `${check.name.replace(/[^\w.-]+/g, "_")}.log`,
    );
    await writeFile(file, log);
    logs.push(file);
  }

  return [
    `This is the user's (@${login}) own PR #${pull.number} "${pull.title}" in ${repo}, branch ${pull.headRefName} → ${pull.baseRefName}.`,
    `Everything about it (description, all review threads with their ids, conversation, checks) is in ${path.join(dir, "pr.md")}.`,
    "",
    "Handle what needs attention:",
    ...(threads.length
      ? [
          `- Unresolved review threads waiting on the user: ${threads.map((t) => `${t.id} (${t.path})`).join(", ")}.`,
          "  For each, change the code if the feedback is right, and draft a reply. If you disagree, don't change the code: reply explaining why, mark the reply DISMISSED and resolve the thread.",
        ]
      : []),
    ...(comments.length
      ? [
          `- New conversation comments since the user last commented (from ${[...new Set(comments.map((c) => `@${c.author}`))].join(", ")}). Address them and draft a top-level reply (threadId null) if one is warranted.`,
        ]
      : []),
    ...(failing.length
      ? [
          `- Failing checks: ${failing.map((c) => c.name).join(", ")}.${logs.length ? ` Full logs (search them, errors can be far from the end): ${logs.join(", ")}.` : " No logs could be fetched."}`,
          "  For a lint, build, type-check or test job, find the command it runs (in its log, or its workflow in .github/workflows) and run the same tool locally with `pnpm dlx`, from the directory the job runs it in, at the version the repository pins (package.json, or the catalog in pnpm-workspace.yaml), with the same env vars and Node options.",
          "  Run it over the same scope as the job: for lint and type-check, everything the job checks (usually the whole package), not only the files you changed; for tests, the failing test files the log names. For example:",
          '  `pnpm dlx eslint@<version> "src/**/*.ts"`, `pnpm dlx prettier@<version> --check .`, `pnpm --package=typescript@<version> dlx tsc --noEmit -p <tsconfig>`, `pnpm dlx vitest@<version> run <files>`.',
          "  Reproduce the failure first, even when you expect to change nothing. Then fix it, run the job's command again, and repeat until it exits 0. The job fails on the exit code, so anything that makes the tool exit non-zero is a failure, warnings and notices included (like eslint's unused suppressions).",
          "  Don't stop when the code looks right, when your own files pass, or when the error you saw in the log is gone: only the job's command exiting 0 shows the job will pass.",
          "  When a tool fails to start or to load its config, that's not a reason to stop: read its error, fix the invocation (directory, version, config or tsconfig path) and run it again. Never fall back to checking by eye.",
          "  An error in a file this PR doesn't touch still fails this PR's job: fix it here too, and say in the summary that it comes from the base branch. Never dismiss a failure as pre-existing or unrelated.",
          "  For any other check, find the cause and fix it. Only a failure that doesn't reproduce locally (a timeout, a runner or network problem) can be left as flaky, with the local run that passes as evidence.",
          "  In the summary, give each command you ran and its last output, failing or not.",
        ]
      : []),
    ...(conflicts.length
      ? [
          `- ${pull.baseRefName} has been merged into the working tree to resolve conflicts. Conflicting files: ${conflicts.join(", ")}.`,
          "  Resolve every conflict marker, keeping both sides' intent. Don't run git merge/commit: Majordome concludes the merge.",
        ]
      : []),
    "",
    "Return a commit message for your changes (null if none) and the replies to post.",
  ].join("\n");
};
