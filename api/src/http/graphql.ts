import { rm } from "node:fs/promises";
import express from "express";
import { server } from "../graphql";
import { db } from "../database";
import type { Run, WorkItem } from "../generated/prisma";
import { approve, approvePull, dismiss, updateProposal } from "../actions";
import { cancel, claudeConfigured } from "../claude/run";
import {
  discardHunk,
  localCheckout,
  pullRequestDiff,
  removeWorktree,
  splitPatch,
  worktreeDiff,
  worktreeDiffStat,
  worktreeHash,
} from "../git";
import {
  getPullDiff,
  getRepository,
  getTeam,
  getViewer,
  listTeamMembers,
  listTeams as listGithubTeams,
  searchRepositories,
} from "../github/client";
import {
  approvers,
  canMerge,
  ciRunning,
  failingChecks,
  lastReview,
  needsReviewer,
  pendingComments,
  pendingThreads,
  type Comment,
  type PullSnapshot,
} from "../github/pulls";
import {
  dismissGuidelineProposal,
  importGuidelines,
  saveGuidelineProposal,
} from "../guidelines";
import {
  getLinearViewer,
  listTeams,
  type IssueSnapshot,
} from "../linear/client";
import { itemPageChanged, live } from "../live";
import { repoDir, worktreeDir } from "../paths";
import { toProposal } from "../proposal";
import {
  deleteSettings,
  getSetting,
  SECRET_SETTINGS,
  setSetting,
  SETTINGS,
} from "../settings";
import {
  discuss,
  discussRule,
  explainRemoval,
  latestSession,
} from "../scheduler";
import { addItem, OUTDATED, pollNow, queueRun, removeItem } from "../watcher";

const connections = async () => {
  const login = await getSetting(SETTINGS.githubLogin);
  const linearName = await getSetting(SETTINGS.linearName);
  return {
    github: login
      ? {
          login,
          name: await getSetting(SETTINGS.githubName),
          email: await getSetting(SETTINGS.githubEmail),
        }
      : null,
    linear: linearName
      ? {
          name: linearName,
          organization: (await getSetting(SETTINGS.linearOrganization)) ?? "",
        }
      : null,
    claude: claudeConfigured(),
  };
};

const requireSetting = async (key: string, what: string) => {
  const value = await getSetting(key);
  if (!value) throw new Error(`${what} is not connected`);
  return value;
};

const syncTeams = async () => {
  const apiKey = await requireSetting(SETTINGS.linearApiKey, "Linear");
  for (const team of await listTeams(apiKey)) {
    await db.linearTeam.upsert({
      where: { id: team.id },
      create: { id: team.id, key: team.key, name: team.name, enabled: false },
      update: { key: team.key, name: team.name },
    });
  }
  return db.linearTeam.findMany({
    orderBy: { key: "asc" },
    include: { repository: true },
  });
};

const workItem = (id: string) =>
  db.workItem.findUniqueOrThrow({
    where: { id },
    include: { repository: true },
  });

// Snapshots from before GitHub/Linear dates were recorded have none until the next poll
const activityAt = (item: { snapshot: unknown; updatedAt: Date }) => {
  const { updatedAt } = item.snapshot as { updatedAt?: string };
  return updatedAt ? new Date(updatedAt) : item.updatedAt;
};

const pullComment = (comment: Comment) => ({
  ...comment,
  createdAt: new Date(comment.createdAt),
});

/**
 * The item's discussions with Claude, in the session behind its proposal: a run from
 * scratch starts a new session, and earlier discussions are not part of the proposal anymore
 */
const discussionRuns = async (workItemId: string) => {
  const session = await latestSession(workItemId);
  return session
    ? db.run.findMany({
        where: {
          workItemId,
          sessionId: session.sessionId,
          OR: [
            { threadId: { not: null } },
            { conversationCommentId: { not: null } },
            { path: { not: null } },
          ],
        },
        orderBy: { startedAt: "asc" },
      })
    : [];
};

const discussionTurn = (run: Run) => ({
  id: run.id,
  message: run.feedback ?? "",
  hunk: run.hunk,
  answer: run.answer,
  status: run.status,
  error: run.error,
});

// Idle statuses share a rank: how an item's last run ended doesn't make it more recent
const ACTIVE_FIRST: Record<WorkItem["status"], number> = {
  READY: 0,
  FAILED: 1,
  RUNNING: 2,
  QUEUED: 3,
  APPLYING: 4,
  WATCHING: 5,
  DISMISSED: 5,
  DONE: 5,
  CLOSED: 6,
};

const workItems = async (all: boolean | undefined) => {
  const items = await db.workItem.findMany({
    where: all ? {} : { status: { not: "CLOSED" } },
    include: { repository: true },
  });
  return items.sort(
    (a, b) =>
      ACTIVE_FIRST[a.status] - ACTIVE_FIRST[b.status] ||
      activityAt(b).getTime() - activityAt(a).getTime(),
  );
};

const findWorkItem = (id: string) =>
  db.workItem
    .findUnique({ where: { id }, include: { repository: true } })
    .then((item) => item ?? undefined);

const guidelineProposals = () =>
  db.guidelineProposal.findMany({
    orderBy: { createdAt: "asc" },
    include: {
      guideline: { include: { repository: true } },
      repository: true,
    },
  });

const { listener, subscriptionServer } = server()({
  Repository: {},
  WorkItem: {
    number: (item) => {
      const { externalId } = item as unknown as { externalId: string };
      return item.kind === "TRIAGE_ISSUE" ? undefined : Number(externalId);
    },
    proposal: (item) => {
      const { proposal } = item as unknown as { proposal: unknown };
      return proposal ? toProposal(proposal) : undefined;
    },
    canMerge: (item) => {
      const { snapshot } = item as unknown as { snapshot: PullSnapshot };
      return (
        item.kind === "AUTHORED_PR" &&
        canMerge(snapshot, item.repository.ignoredChecks)
      );
    },
    needsReviewer: (item) => {
      const { snapshot } = item as unknown as { snapshot: PullSnapshot };
      return (
        item.kind === "AUTHORED_PR" &&
        needsReviewer(snapshot, item.repository.ignoredChecks)
      );
    },
    ciRunning: (item) => {
      const { snapshot } = item as unknown as { snapshot: PullSnapshot };
      return (
        item.kind === "AUTHORED_PR" &&
        ciRunning(snapshot, item.repository.ignoredChecks)
      );
    },
    author: (item) => {
      const { snapshot } = item as unknown as { snapshot: PullSnapshot };
      return item.kind === "TRIAGE_ISSUE" ? undefined : snapshot.author;
    },
    reviewDecision: (item) => {
      const { snapshot } = item as unknown as { snapshot: PullSnapshot };
      return item.kind === "TRIAGE_ISSUE"
        ? undefined
        : (snapshot.reviewDecision ?? undefined);
    },
    approvedBy: (item) => {
      if (item.kind !== "AUTHORED_PR") return [];
      const { snapshot } = item as unknown as { snapshot: PullSnapshot };
      return approvers(snapshot);
    },
    signals: async (item) => {
      const none = {
        threads: 0,
        comments: 0,
        failingChecks: [] as Array<string>,
        conflicting: false,
        priority: null as string | null,
      };
      if (item.kind === "TRIAGE_ISSUE") {
        const { snapshot } = item as unknown as { snapshot: IssueSnapshot };
        return {
          ...none,
          priority:
            snapshot.priority === "No priority" ? null : snapshot.priority,
        };
      }
      if (item.kind !== "AUTHORED_PR") return none;
      const { snapshot } = item as unknown as { snapshot: PullSnapshot };
      const login = (await getSetting(SETTINGS.githubLogin)) ?? "";
      return {
        threads: pendingThreads(snapshot, login).length,
        comments: pendingComments(snapshot, login).length,
        failingChecks: failingChecks(
          snapshot,
          item.repository.ignoredChecks,
        ).map((check) => check.name),
        conflicting: snapshot.mergeable === "CONFLICTING",
        priority: null,
      };
    },
    myReview: async (item) => {
      if (item.kind !== "REVIEW_REQUEST") return undefined;
      const { snapshot } = item as unknown as { snapshot: PullSnapshot };
      return lastReview(
        snapshot,
        (await getSetting(SETTINGS.githubLogin)) ?? "",
      )?.state;
    },
    activityAt: (item) =>
      activityAt(item as unknown as { snapshot: unknown; updatedAt: Date }),
    reasons: (item) => {
      const { reasons } = item as unknown as { reasons: Array<string> };
      return reasons.filter((reason) => reason !== OUTDATED);
    },
    outdated: (item) => {
      const { reasons } = item as unknown as { reasons: Array<string> };
      return reasons.includes(OUTDATED);
    },
    threads: async (item) => {
      if (item.kind !== "AUTHORED_PR") return [];
      const { snapshot, proposal } = item as unknown as {
        snapshot: PullSnapshot;
        proposal: unknown;
      };
      const pending = pendingThreads(
        snapshot,
        (await getSetting(SETTINGS.githubLogin)) ?? "",
      );
      const replied = new Set(
        toProposal(proposal).replies.map((reply) => reply.threadId),
      );
      const discussions = await discussionRuns(item.id);
      return snapshot.threads
        .filter((thread) => pending.includes(thread) || replied.has(thread.id))
        .map((thread) => ({
          ...thread,
          comments: thread.comments.map(pullComment),
          discussion: discussions
            .filter((run) => run.threadId === thread.id)
            .map(discussionTurn),
        }));
    },
    changeDiscussions: async (item) => {
      if (item.kind !== "AUTHORED_PR") return [];
      const discussions = await discussionRuns(item.id);
      const paths = new Set(
        discussions.flatMap((run) => (run.path === null ? [] : [run.path])),
      );
      return [...paths].map((path) => ({
        path,
        turns: discussions
          .filter((run) => run.path === path)
          .map(discussionTurn),
      }));
    },
    // A comment's id is only ever in the proposal it was written for, so these need no session to tell them apart:
    // the user's reasons for removing comments are runs with no session of their own
    commentDiscussions: async (item) => {
      if (item.kind !== "REVIEW_REQUEST") return [];
      const runs = await db.run.findMany({
        where: { workItemId: item.id, commentId: { not: null } },
        orderBy: { startedAt: "asc" },
      });
      const commentIds = new Set(
        runs.flatMap((run) => (run.commentId === null ? [] : [run.commentId])),
      );
      return [...commentIds].map((commentId) => ({
        commentId,
        turns: runs
          .filter((run) => run.commentId === commentId)
          .map(discussionTurn),
      }));
    },
    guidelineProposals: (item) =>
      db.guidelineProposal.findMany({
        where: { run: { workItemId: item.id } },
        orderBy: { createdAt: "asc" },
        include: {
          guideline: { include: { repository: true } },
          repository: true,
        },
      }),
    newComments: async (item) => {
      if (item.kind !== "AUTHORED_PR") return [];
      const { snapshot } = item as unknown as { snapshot: PullSnapshot };
      const pending = pendingComments(
        snapshot,
        (await getSetting(SETTINGS.githubLogin)) ?? "",
      );
      const discussions = await discussionRuns(item.id);
      // A discussed comment stays listed once it isn't new anymore, or its discussion would vanish
      return snapshot.comments.flatMap((comment) => {
        const discussion = discussions.filter(
          (run) => run.conversationCommentId === comment.id,
        );
        return pending.includes(comment) || discussion.length > 0
          ? [
              {
                ...pullComment(comment),
                discussion: discussion.map(discussionTurn),
              },
            ]
          : [];
      });
    },
    diff: (item) => worktreeDiff(item.id),
    diffStat: (item) =>
      item.status === "READY" ? worktreeDiffStat(item.id) : undefined,
    pullStat: (item) => {
      if (item.kind === "TRIAGE_ISSUE") return undefined;
      const { snapshot } = item as unknown as { snapshot: PullSnapshot };
      return snapshot.size;
    },
    pullDiff: async (item) => {
      if (item.kind === "TRIAGE_ISSUE") return [];
      const { snapshot } = item as unknown as { snapshot: PullSnapshot };
      const local = await pullRequestDiff(item.id, snapshot.baseRefName);
      if (local) return local;
      const token = await requireSetting(SETTINGS.githubToken, "GitHub");
      return splitPatch(
        await getPullDiff(
          token,
          snapshot.owner,
          snapshot.repo,
          snapshot.number,
        ),
      );
    },
    worktreePath: (item) => worktreeDir(item.id),
    checkoutPath: async (item) =>
      (await localCheckout(item.repository)) ?? undefined,
    runs: (item) =>
      db.run.findMany({
        where: { workItemId: item.id },
        orderBy: { startedAt: "desc" },
        take: 20,
      }),
  },
  Run: {
    events: (run) =>
      db.runEvent.findMany({
        where: { runId: run.id },
        orderBy: { at: "asc" },
      }),
  },
  GithubConnection: {},
  LinearConnection: {},
  Connections: {},
  GithubTeam: {},
  LinearTeam: {},
  Guideline: {},
  GuidelineImportResult: {},
  GuidelineProposal: {
    workItem: (proposal) =>
      db.workItem.findFirstOrThrow({
        where: { runs: { some: { id: proposal.runId } } },
        include: { repository: true },
      }),
    discussion: async (proposal) =>
      (
        await db.run.findMany({
          where: { guidelineProposalId: proposal.id },
          orderBy: { startedAt: "asc" },
        })
      ).map(discussionTurn),
  },
  CommentDiscussion: {},
  Reply: {},
  ReviewComment: {},
  PullComment: {},
  ConversationComment: {},
  ReviewThread: {},
  DiscussionTurn: {},
  ChangeDiscussion: {},
  Proposal: {},
  FileDiff: {},
  DiffStat: {},
  Signals: {},
  RunEvent: {},
})({
  Query: {
    connections,
    repositories: () =>
      db.repository.findMany({ orderBy: [{ owner: "asc" }, { name: "asc" }] }),
    availableRepositories: async (args) =>
      searchRepositories(
        await requireSetting(SETTINGS.githubToken, "GitHub"),
        args?.search,
      ),
    githubTeams: () =>
      db.githubTeam.findMany({
        orderBy: [{ organization: "asc" }, { slug: "asc" }],
      }),
    availableGithubTeams: async (args) => {
      const needle = args?.search?.toLowerCase().trim();
      const teams = await listGithubTeams(
        await requireSetting(SETTINGS.githubToken, "GitHub"),
      );
      return teams
        .filter(
          (team) =>
            !needle ||
            `${team.organization}/${team.slug} ${team.name}`
              .toLowerCase()
              .includes(needle),
        )
        .map((team) => `${team.organization}/${team.slug}`)
        .sort();
    },
    linearTeams: () =>
      db.linearTeam.findMany({
        orderBy: { key: "asc" },
        include: { repository: true },
      }),
    guidelines: () =>
      db.guideline.findMany({
        orderBy: { createdAt: "asc" },
        include: { repository: true },
      }),
    guidelineProposals,
    workItems: (args) => workItems(args?.all),
    workItem: ({ id }) => findWorkItem(id),
    setting: async ({ key }) =>
      SECRET_SETTINGS.includes(key)
        ? undefined
        : ((await getSetting(key)) ?? undefined),
  },
  Mutation: {
    connectGithub: async ({ token, email }) => {
      const viewer = await getViewer(token.trim());
      await setSetting(SETTINGS.githubToken, token.trim());
      await setSetting(SETTINGS.githubLogin, viewer.login);
      await setSetting(SETTINGS.githubName, viewer.name ?? viewer.login);
      const commitEmail = email?.trim() || viewer.email;
      if (commitEmail) await setSetting(SETTINGS.githubEmail, commitEmail);
      return connections();
    },
    connectLinear: async ({ apiKey }) => {
      const viewer = await getLinearViewer(apiKey.trim());
      await setSetting(SETTINGS.linearApiKey, apiKey.trim());
      await setSetting(SETTINGS.linearName, viewer.name);
      await setSetting(SETTINGS.linearOrganization, viewer.organization);
      await syncTeams();
      return connections();
    },
    disconnect: async ({ service }) => {
      if (service === "github") {
        await deleteSettings([
          SETTINGS.githubToken,
          SETTINGS.githubLogin,
          SETTINGS.githubName,
          SETTINGS.githubEmail,
        ]);
      } else if (service === "linear") {
        await deleteSettings([
          SETTINGS.linearApiKey,
          SETTINGS.linearName,
          SETTINGS.linearOrganization,
        ]);
      } else {
        throw new Error(`Unknown service ${service}`);
      }
      return connections();
    },
    setSetting: async ({ key, value }) => {
      if (SECRET_SETTINGS.includes(key))
        throw new Error("Use the connect mutations for tokens");
      if (value.trim()) await setSetting(key, value.trim());
      else await deleteSettings([key]);
      return value.trim() || undefined;
    },

    addRepository: async ({ fullName }) => {
      const match = fullName
        .trim()
        .match(/(?:github\.com[/:])?([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/);
      if (!match) throw new Error("Expected owner/name");
      const token = await requireSetting(SETTINGS.githubToken, "GitHub");
      const repo = await getRepository(token, match[1], match[2]);
      const [owner, name] = repo.full_name.split("/");
      const repository = await db.repository.upsert({
        where: { owner_name: { owner, name } },
        create: { owner, name, defaultBranch: repo.default_branch },
        update: { enabled: true, defaultBranch: repo.default_branch },
      });
      void pollNow();
      return repository;
    },
    updateRepository: async ({ id, enabled, defaultBranch, ignoredChecks }) => {
      const repository = await db.repository.update({
        where: { id },
        data: {
          ...(enabled != null ? { enabled } : {}),
          ...(defaultBranch ? { defaultBranch } : {}),
          ...(ignoredChecks
            ? {
                ignoredChecks: [
                  ...new Set(
                    ignoredChecks.map((name) => name.trim()).filter(Boolean),
                  ),
                ],
              }
            : {}),
        },
      });
      // So the inbox stops showing the ignored failures without waiting for the next poll
      if (ignoredChecks) void pollNow();
      return repository;
    },
    removeRepository: async ({ id }) => {
      const repository = await db.repository.findUniqueOrThrow({
        where: { id },
        include: { items: true },
      });
      for (const item of repository.items) {
        cancel(item.id);
        await removeWorktree(item.id, repository).catch(console.error);
      }
      await db.repository.delete({ where: { id } });
      await rm(repoDir(repository.owner, repository.name), {
        recursive: true,
        force: true,
      });
      return true;
    },

    addGithubTeam: async ({ fullName }) => {
      const match = fullName
        .trim()
        .match(
          /^(?:.*github\.com\/orgs\/)?@?([\w.-]+)\/(?:teams\/)?([\w.-]+)\/?$/,
        );
      if (!match) throw new Error("Expected the team as org/team");
      const token = await requireSetting(SETTINGS.githubToken, "GitHub");
      const { organization, slug, name } = await getTeam(
        token,
        match[1],
        match[2],
      );
      // The REST API shows a team without read:org, but polling reads it through GraphQL, which doesn't
      await listTeamMembers(token, organization, slug);
      const team = await db.githubTeam.upsert({
        where: { organization_slug: { organization, slug } },
        create: { organization, slug, name },
        update: { name, enabled: true },
      });
      void pollNow();
      return team;
    },
    updateGithubTeam: async ({ id, enabled }) => {
      const team = await db.githubTeam.update({
        where: { id },
        data: { enabled },
      });
      void pollNow();
      return team;
    },
    removeGithubTeam: async ({ id }) => {
      await db.githubTeam.delete({ where: { id } });
      void pollNow();
      return true;
    },

    syncLinearTeams: () => syncTeams(),
    updateLinearTeam: async ({ id, enabled, repositoryId }) => {
      const team = await db.linearTeam.update({
        where: { id },
        data: {
          ...(enabled != null ? { enabled } : {}),
          ...(repositoryId !== undefined
            ? { repositoryId: repositoryId || null }
            : {}),
        },
        include: { repository: true },
      });
      void pollNow();
      return team;
    },

    saveGuideline: async ({ id, title, body, kind, repositoryId, enabled }) => {
      const data = {
        title,
        body,
        kind: kind ?? null,
        repositoryId: repositoryId || null,
        enabled,
      };
      return id
        ? db.guideline.update({
            where: { id },
            data,
            include: { repository: true },
          })
        : db.guideline.create({ data, include: { repository: true } });
    },
    deleteGuideline: async ({ id }) => {
      await db.guideline.delete({ where: { id } });
      return true;
    },
    importGuidelines: ({ guidelines }) => importGuidelines(guidelines),
    saveGuidelineProposal: ({ id, title, body, kind, repositoryId }) =>
      saveGuidelineProposal(id, {
        title,
        body,
        kind: kind ?? null,
        repositoryId: repositoryId || null,
      }),
    dismissGuidelineProposal: async ({ id }) => {
      await dismissGuidelineProposal(id);
      return true;
    },
    discussGuidelineProposal: async ({ id, message }) => {
      await discussRule(id, message);
      return db.guidelineProposal.findUniqueOrThrow({
        where: { id },
        include: {
          guideline: { include: { repository: true } },
          repository: true,
        },
      });
    },

    refresh: async () => {
      await pollNow();
      return true;
    },
    runItem: async ({ id, feedback }) => {
      await queueRun(id, feedback);
      return workItem(id);
    },
    addItem: ({ input, repository }) => addItem(input, repository),
    removeItem: async ({ id }) => {
      await removeItem(id);
      return workItem(id);
    },
    cancelRun: async ({ id }) => {
      const item = await workItem(id);
      if (item.status === "QUEUED") {
        return db.workItem.update({
          where: { id },
          data: { status: "DISMISSED" },
          include: { repository: true },
        });
      }
      cancel(id);
      return item;
    },
    discuss: async ({ id, threadId, message }) => {
      await discuss(id, { threadId }, message);
      return workItem(id);
    },
    discussConversationComment: async ({ id, commentId, message }) => {
      await discuss(id, { conversationCommentId: commentId }, message);
      return workItem(id);
    },
    discussComment: async ({ id, commentId, message }) => {
      await discuss(id, { commentId }, message);
      return workItem(id);
    },
    explainRemoval: async ({ id, commentId, why }) => {
      await explainRemoval(id, commentId, why);
      return workItem(id);
    },
    discussChange: async ({ id, path, hunk, message }) => {
      await discuss(id, { path, hunk: hunk ?? null }, message);
      return workItem(id);
    },
    updateProposal: ({ id, proposal }) =>
      updateProposal(id, () => toProposal(proposal)),
    discardHunk: async ({ id, path, hunk }) => {
      const item = await workItem(id);
      if (item.kind !== "AUTHORED_PR")
        throw new Error("Only changes to your own PR can be discarded");
      if (item.status !== "READY")
        throw new Error("Only a ready proposal's changes can be discarded");
      await discardHunk(id, path, hunk);
      itemPageChanged(id);
      return item;
    },
    approve: async ({ id }) => {
      await approve(id);
      return workItem(id);
    },
    dismiss: async ({ id }) => {
      await dismiss(id);
      return workItem(id);
    },
    approvePull: async ({ id }) => {
      await approvePull(id);
      return workItem(id);
    },
  },
  Subscription: {
    workItems: (args) =>
      live(
        () => workItems(args?.all),
        (change) => change.on === "item" && change.listed,
      ),
    workItem: ({ id }) =>
      live(
        () => findWorkItem(id),
        (change) =>
          change.on === "item" &&
          (change.itemId === id || change.itemId === null),
        // The user can edit the worktree in their editor, or resume the session from their clone
        () => worktreeHash(id),
      ),
    guidelineProposals: () =>
      live(guidelineProposals, (change) => change.on === "guidelineProposals"),
  },
});

export { subscriptionServer };

const graphqlRouter = express.Router();

graphqlRouter.post("/", async (request, response) => {
  response.setHeader("Content-Type", "application/json");

  try {
    await listener(request, response);
  } catch (error) {
    console.error(error);
    response.status(500).json({});
  }
});

export default graphqlRouter;
