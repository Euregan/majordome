import { db } from "./database";
import { Prisma } from "./generated/prisma";
import { commitAndPush, removeWorktree } from "./git";
import {
  addIssueComment,
  createPullRequest,
  GithubError,
  getViewer,
  replyToThread,
  requestTeamReview,
  resolveThread,
  submitReview,
} from "./github/client";
import type { IssueSnapshot } from "./linear/client";
import {
  postedComments,
  reviewMarks,
  toProposal,
  type Proposal,
} from "./proposal";
import { learnFromOwnComments } from "./scheduler";
import { getSetting, SETTINGS } from "./settings";
import { pollNow } from "./watcher";

const author = async () => {
  const login = await getSetting(SETTINGS.githubLogin);
  const token = await getSetting(SETTINGS.githubToken);
  if (!login || !token) throw new Error("GitHub is not connected");
  const name = (await getSetting(SETTINGS.githubName)) || login;
  let email = await getSetting(SETTINGS.githubEmail);
  if (!email) {
    const viewer = await getViewer(token);
    email = `${viewer.id}+${login}@users.noreply.github.com`;
  }
  return { token, author: { name, email } };
};

// Triage fixes go to the GitHub team named like the issue's Linear team, and GitHub derives a team's slug from its name this way
const githubTeamSlug = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

const inlineFallback = (proposal: Proposal) =>
  [
    proposal.reviewBody ?? "",
    ...postedComments(proposal).map(
      (c) => `**${c.path}:${c.line}**\n${c.body}`,
    ),
  ]
    .filter(Boolean)
    .join("\n\n");

/**
 * Publishes an approved proposal: commits and pushes in the user's name, posts
 * replies and resolves threads, submits reviews, opens PRs for triage fixes.
 */
export const approve = async (id: string) => {
  const item = await db.workItem.findUniqueOrThrow({
    where: { id },
    include: { repository: true },
  });
  if (item.status !== "READY")
    throw new Error(
      `Only a ready proposal can be approved (this one is ${item.status})`,
    );
  const proposal = toProposal(item.proposal);
  const { owner, name } = item.repository;

  await db.workItem.update({
    where: { id },
    data: { status: "APPLYING", error: null },
  });
  const done: Array<string> = [];
  let reviewRequestError: string | null = null;

  try {
    const { token, author: commitAuthor } = await author();

    if (item.kind === "AUTHORED_PR") {
      const pushed = await commitAndPush(
        id,
        item.branch!,
        proposal.commitMessage?.trim() || "Address review feedback",
        commitAuthor,
      );
      if (pushed) done.push("pushed");
      for (const reply of proposal.replies) {
        if (!reply.body.trim()) continue;
        if (reply.threadId) {
          await replyToThread(token, reply.threadId, reply.body);
          if (reply.resolve) await resolveThread(token, reply.threadId);
        } else {
          await addIssueComment(
            token,
            owner,
            name,
            Number(item.externalId),
            reply.body,
          );
        }
        done.push(`replied${reply.threadId ? ` to ${reply.threadId}` : ""}`);
      }
    }

    if (item.kind === "REVIEW_REQUEST") {
      const review = {
        event: proposal.reviewEvent ?? "COMMENT",
        body: proposal.reviewBody ?? "",
        commitId: item.headSha,
        comments: postedComments(proposal),
      };
      try {
        await submitReview(token, owner, name, Number(item.externalId), review);
      } catch (error) {
        // An inline comment outside the diff fails the whole review: fold them into the body
        if (
          !(error instanceof GithubError) ||
          error.status !== 422 ||
          review.comments.length === 0
        )
          throw error;
        await submitReview(token, owner, name, Number(item.externalId), {
          ...review,
          body: inlineFallback(proposal),
          comments: [],
        });
      }
      done.push("review submitted");
      // Learning from the user's comments is a bonus: it never fails the approval
      void learnFromOwnComments(id).catch((error: unknown) =>
        console.error(`[learn ${id}]`, error),
      );
    }

    if (item.kind === "TRIAGE_ISSUE") {
      const issue = item.snapshot as unknown as IssueSnapshot;
      const pushed = await commitAndPush(
        id,
        item.branch!,
        proposal.commitMessage?.trim() || `Fix ${issue.identifier}`,
        commitAuthor,
      );
      if (!pushed)
        throw new Error(
          "The proposal has no changes to open a pull request with",
        );
      const pull = await createPullRequest(token, owner, name, {
        title: proposal.prTitle?.trim() || issue.title,
        body: `${proposal.prBody ?? ""}\n\nFixes ${issue.identifier}`.trim(),
        head: item.branch!,
        base: item.repository.defaultBranch,
      });
      done.push(`opened ${pull.html_url}`);
      await db.workItem.update({
        where: { id },
        data: {
          snapshot: {
            ...issue,
            pullRequestUrl: pull.html_url,
          } satisfies IssueSnapshot as unknown as Prisma.InputJsonValue,
        },
      });
      const linearTeam = await db.linearTeam.findUnique({
        where: { id: issue.teamId },
      });
      // The PR is open by now, so a failed request must not send the item back to READY: approving again would open a second PR
      if (linearTeam) {
        const team = githubTeamSlug(linearTeam.name);
        reviewRequestError = await requestTeamReview(
          token,
          owner,
          name,
          pull.number,
          team,
        ).then(
          () => null,
          (error: unknown) =>
            `Opened ${pull.html_url}, but couldn't request a review from the ${team} team: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      // The PR carries on as an item of its own, whose runs check out the same branch: git refuses a branch checked out in another worktree
      await removeWorktree(id, item.repository).catch(console.error);
    }

    const updated = await db.workItem.update({
      where: { id },
      data: {
        status: item.kind === "TRIAGE_ISSUE" ? "CLOSED" : "DONE",
        reasons: [],
        error: reviewRequestError,
      },
    });
    // Pick up the new state (pushed commit, replied threads) right away
    void pollNow();
    return updated;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    // Keep it READY so the user can fix the proposal and retry; say what already went out
    await db.workItem.update({
      where: { id },
      data: {
        status: "READY",
        error: done.length
          ? `${message} (already done: ${done.join(", ")})`
          : message,
      },
    });
    throw error;
  }
};

/** Approves someone else's PR on GitHub as it is, with no comment, and drops any proposal */
export const approvePull = async (id: string) => {
  const item = await db.workItem.findUniqueOrThrow({
    where: { id },
    include: { repository: true },
  });
  if (item.kind !== "REVIEW_REQUEST")
    throw new Error("Only someone else's PR can be approved");
  if (item.status === "RUNNING" || item.status === "APPLYING")
    throw new Error("Wait for the current run to finish");
  const token = await getSetting(SETTINGS.githubToken);
  if (!token) throw new Error("GitHub is not connected");
  await submitReview(
    token,
    item.repository.owner,
    item.repository.name,
    Number(item.externalId),
    {
      event: "APPROVE",
      body: "",
      commitId: item.headSha,
      comments: [],
    },
  );
  await removeWorktree(id, item.repository);
  return db.workItem.update({
    where: { id },
    data: { status: "DONE", proposal: Prisma.DbNull, error: null },
  });
};

/** Saves edits to a ready proposal, marked as edited so the watcher doesn't replace it with a new run */
export const updateProposal = async (
  id: string,
  edit: (proposal: Proposal) => Proposal,
) => {
  const item = await db.workItem.findUniqueOrThrow({ where: { id } });
  if (item.status !== "READY")
    throw new Error("Only a ready proposal can be edited");
  return db.workItem.update({
    where: { id },
    data: {
      proposal: {
        ...edit(toProposal(item.proposal)),
        edited: true,
        worktreeHash: reviewMarks(item.proposal).worktreeHash,
      },
    },
    include: { repository: true },
  });
};

export const dismiss = async (id: string) => {
  const item = await db.workItem.findUniqueOrThrow({
    where: { id },
    include: { repository: true },
  });
  if (item.status === "RUNNING" || item.status === "APPLYING")
    throw new Error("Wait for the current run to finish");
  await removeWorktree(id, item.repository);
  return db.workItem.update({
    where: { id },
    data: { status: "DISMISSED", proposal: Prisma.DbNull, error: null },
  });
};
