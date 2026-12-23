import express from "express";
import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { localhostHostValidation } from "@modelcontextprotocol/sdk/server/middleware/hostHeaderValidation.js";
import { db } from "../database";
import { dismiss, updateProposal } from "../actions";
import {
  type Guideline,
  Prisma,
  type Repository,
  WorkItemKind,
} from "../generated/prisma";
import { dismissGuidelineProposal, saveGuidelineProposal } from "../guidelines";
import { toProposal } from "../proposal";
import { worktreeDiff } from "../git";
import { discussRule } from "../scheduler";
import { addItem, OUTDATED, queueRun, removeItem } from "../watcher";

const WEB_URL = "http://localhost:5180";

type ItemRow = Awaited<ReturnType<typeof findItem>>;

const findItem = (id: string) =>
  db.workItem.findUniqueOrThrow({
    where: { id },
    include: { repository: true },
  });

const summary = (item: ItemRow) => ({
  id: item.id,
  kind: item.kind,
  status: item.status,
  title: item.title,
  url: item.url,
  repository: `${item.repository.owner}/${item.repository.name}`,
  identifier: item.identifier,
  manual: item.manual,
  // A review found through a watched GitHub team: who of it is asked, since the user isn't
  requestedFrom: item.requestedFrom,
  reasons: item.reasons.filter((reason) => reason !== OUTDATED),
  outdated: item.reasons.includes(OUTDATED),
  error: item.error,
  // Approving (commit, push, post) only happens in the web app
  review: `${WEB_URL}/items/${item.id}`,
});

const details = async (id: string) => {
  const item = await findItem(id);
  return {
    ...summary(item),
    proposal: item.proposal ? toProposal(item.proposal) : null,
    changedFiles: (await worktreeDiff(id)).map(
      (file) => `${file.status} ${file.path}`,
    ),
  };
};

const repositoryName = (repository: Repository | null) =>
  repository ? `${repository.owner}/${repository.name}` : null;

const findRepositoryId = async (fullName: string) => {
  const [owner, name] = fullName.split("/");
  const repository = await db.repository.findFirst({
    where: {
      owner: { equals: owner, mode: "insensitive" },
      name: { equals: name, mode: "insensitive" },
    },
  });
  if (!repository) throw new Error(`${fullName} isn't in Majordome`);
  return repository.id;
};

const guidelineSummary = (
  guideline: Guideline & { repository: Repository | null },
) => ({
  id: guideline.id,
  title: guideline.title,
  body: guideline.body,
  kind: guideline.kind,
  repository: repositoryName(guideline.repository),
  enabled: guideline.enabled,
});

const listGuidelines = async () =>
  (
    await db.guideline.findMany({
      orderBy: { createdAt: "asc" },
      include: { repository: true },
    })
  ).map(guidelineSummary);

const PROPOSAL_INCLUDE = {
  guideline: { include: { repository: true } },
  repository: true,
  run: { include: { workItem: true } },
  discussion: { orderBy: { startedAt: "asc" } },
} satisfies Prisma.GuidelineProposalInclude;

const proposalSummary = (
  proposal: Prisma.GuidelineProposalGetPayload<{
    include: typeof PROPOSAL_INCLUDE;
  }>,
) => ({
  id: proposal.id,
  title: proposal.title,
  body: proposal.body,
  kind: proposal.kind,
  repository: repositoryName(proposal.repository),
  rewrites: proposal.guideline ? guidelineSummary(proposal.guideline) : null,
  item: { id: proposal.run.workItem.id, title: proposal.run.workItem.title },
  discussion: proposal.discussion.map((run) => ({
    message: run.feedback ?? "",
    answer: run.answer,
    status: run.status,
    error: run.error,
  })),
});

const listProposals = async (itemId?: string) =>
  (
    await db.guidelineProposal.findMany({
      where: itemId ? { run: { workItemId: itemId } } : {},
      orderBy: { createdAt: "asc" },
      include: PROPOSAL_INCLUDE,
    })
  ).map(proposalSummary);

const KIND = z
  .enum(WorkItemKind)
  .describe(
    "The work it applies to: AUTHORED_PR (your PRs), REVIEW_REQUEST (reviewing someone else's PR) or TRIAGE_ISSUE (fixing a Linear issue)",
  );

const REPOSITORY = z
  .string()
  .regex(/^[\w.-]+\/[\w.-]+$/, "Expected the repository as owner/name")
  .describe("owner/name of a repository in Majordome");

const json = (value: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }],
});

const buildServer = () => {
  const server = new McpServer({ name: "majordome", version: "1.0.0" });

  server.registerTool(
    "add_item",
    {
      description:
        "Track a GitHub PR or Linear issue in Majordome and let Claude prepare work on it. A PR you authored gets its review threads, CI and conflicts handled; anyone else's PR gets a review; a Linear issue gets a fix on its branch. Claude starts right away when there's something to do.",
      inputSchema: {
        input: z
          .string()
          .describe(
            "A PR URL or owner/name#123, or a Linear issue URL or identifier (ENG-123)",
          ),
        repository: z
          .string()
          .optional()
          .describe(
            "owner/name the fix goes to, for a Linear issue whose team has no repository set in Majordome",
          ),
      },
    },
    async ({ input, repository }) =>
      json(summary(await addItem(input, repository))),
  );

  server.registerTool(
    "list_items",
    {
      description:
        "List what Majordome tracks, most urgent first: proposals waiting for review, runs in progress, watched PRs",
      inputSchema: { includeClosed: z.boolean().optional() },
    },
    async ({ includeClosed }) => {
      const items = await db.workItem.findMany({
        where: includeClosed ? {} : { status: { not: "CLOSED" } },
        include: { repository: true },
        orderBy: { updatedAt: "desc" },
      });
      return json(items.map(summary));
    },
  );

  server.registerTool(
    "get_item",
    {
      description:
        "An item's details: Claude's proposal (summary, commit message, replies, review) and the files it changed",
      inputSchema: { id: z.string() },
    },
    async ({ id }) => json(await details(id)),
  );

  server.registerTool(
    "update_reply",
    {
      description:
        "Edit a reply Claude proposes on your PR before it's approved: its text, or whether it resolves the review thread. An empty body drops the reply so nothing is posted. Returns the item as get_item does.",
      inputSchema: {
        id: z.string(),
        index: z
          .number()
          .int()
          .min(0)
          .describe(
            "The reply's 0-based position in get_item's proposal.replies",
          ),
        body: z.string().optional(),
        resolve: z
          .boolean()
          .optional()
          .describe("Only for a reply in a review thread"),
      },
    },
    async ({ id, index, body, resolve }) => {
      await updateProposal(id, (proposal) => {
        const reply = proposal.replies.at(index);
        if (!reply)
          throw new Error(`The proposal has no reply at index ${index}`);
        if (resolve !== undefined && !reply.threadId)
          throw new Error("Only a reply in a review thread can resolve it");
        return {
          ...proposal,
          replies:
            body?.trim() === ""
              ? proposal.replies.toSpliced(index, 1)
              : proposal.replies.with(index, {
                  ...reply,
                  body: body ?? reply.body,
                  resolve: resolve ?? reply.resolve,
                }),
        };
      });
      return json(await details(id));
    },
  );

  server.registerTool(
    "update_comment",
    {
      description:
        "Edit an inline comment of the review Claude proposes on someone else's PR before it's approved. An empty body drops the comment. Returns the item as get_item does.",
      inputSchema: {
        id: z.string(),
        index: z
          .number()
          .int()
          .min(0)
          .describe(
            "The comment's 0-based position in get_item's proposal.reviewComments",
          ),
        body: z.string(),
      },
    },
    async ({ id, index, body }) => {
      await updateProposal(id, (proposal) => {
        const comment = proposal.reviewComments.at(index);
        if (!comment)
          throw new Error(
            `The proposal has no inline comment at index ${index}`,
          );
        return {
          ...proposal,
          reviewComments: body.trim()
            ? proposal.reviewComments.with(index, { ...comment, body })
            : proposal.reviewComments.with(index, {
                ...comment,
                removed: true,
              }),
        };
      });
      return json(await details(id));
    },
  );

  server.registerTool(
    "run_item",
    {
      description:
        "Run Claude again on an item, from scratch or with feedback on its current proposal",
      inputSchema: { id: z.string(), feedback: z.string().optional() },
    },
    async ({ id, feedback }) => {
      await queueRun(id, feedback);
      return json(summary(await findItem(id)));
    },
  );

  server.registerTool(
    "dismiss_item",
    {
      description:
        "Drop Claude's proposal on an item; it wakes up again on the next change",
      inputSchema: { id: z.string() },
    },
    async ({ id }) => {
      await dismiss(id);
      return json(summary(await findItem(id)));
    },
  );

  server.registerTool(
    "remove_item",
    {
      description: "Stop tracking an item that was added by hand",
      inputSchema: { id: z.string() },
    },
    async ({ id }) => {
      await removeItem(id);
      return json(summary(await findItem(id)));
    },
  );

  server.registerTool(
    "list_guidelines",
    {
      description:
        "List the guidelines added to Claude's instructions when it works on an item. A guideline whose kind or repository is null applies to every kind of work or every repository; a disabled one isn't applied.",
    },
    async () => json(await listGuidelines()),
  );

  server.registerTool(
    "add_guideline",
    {
      description:
        "Add a guideline to Claude's instructions. Without a kind or a repository, it applies to every kind of work or every repository. Returns it as list_guidelines does.",
      inputSchema: {
        title: z.string(),
        body: z.string(),
        kind: KIND.optional(),
        repository: REPOSITORY.optional(),
      },
    },
    async ({ title, body, kind, repository }) =>
      json(
        guidelineSummary(
          await db.guideline.create({
            data: {
              title,
              body,
              kind,
              repositoryId: repository && (await findRepositoryId(repository)),
            },
            include: { repository: true },
          }),
        ),
      ),
  );

  server.registerTool(
    "update_guideline",
    {
      description:
        "Edit a guideline: only the fields given change. A null kind or repository applies it to every kind of work or every repository. Returns it as list_guidelines does.",
      inputSchema: {
        id: z.string(),
        title: z.string().optional(),
        body: z.string().optional(),
        kind: KIND.nullable().optional(),
        repository: REPOSITORY.nullable().optional(),
        enabled: z.boolean().optional(),
      },
    },
    async ({ id, repository, ...data }) =>
      json(
        guidelineSummary(
          await db.guideline.update({
            where: { id },
            data: {
              ...data,
              repositoryId: repository && (await findRepositoryId(repository)),
            },
            include: { repository: true },
          }),
        ),
      ),
  );

  server.registerTool(
    "delete_guideline",
    {
      description:
        "Delete a guideline, and the rules Claude proposed to rewrite it. Returns the remaining guidelines as list_guidelines does.",
      inputSchema: { id: z.string() },
    },
    async ({ id }) => {
      await db.guideline.delete({ where: { id } });
      return json(await listGuidelines());
    },
  );

  server.registerTool(
    "list_guideline_proposals",
    {
      description:
        "List the rules Claude proposed from your feedback, until they're saved or dismissed: each adds a guideline, or rewrites the one in `rewrites`. Each comes with the item whose feedback led to it, and your discussion with Claude about it.",
      inputSchema: {
        itemId: z
          .string()
          .optional()
          .describe("Only the rules proposed from feedback on this item"),
      },
    },
    async ({ itemId }) => json(await listProposals(itemId)),
  );

  server.registerTool(
    "save_guideline_proposal",
    {
      description:
        "Save a rule Claude proposed: adds it to the guidelines, or rewrites the guideline it's about. The fields given replace what Claude proposed; a null kind or repository applies it to every kind of work or every repository. Returns the guideline as list_guidelines does.",
      inputSchema: {
        id: z.string(),
        title: z.string().optional(),
        body: z.string().optional(),
        kind: KIND.nullable().optional(),
        repository: REPOSITORY.nullable().optional(),
      },
    },
    async ({ id, title, body, kind, repository }) => {
      const proposal = await db.guidelineProposal.findUniqueOrThrow({
        where: { id },
      });
      return json(
        guidelineSummary(
          await saveGuidelineProposal(id, {
            title: title ?? proposal.title,
            body: body ?? proposal.body,
            kind: kind === undefined ? proposal.kind : kind,
            repositoryId:
              repository === undefined
                ? proposal.repositoryId
                : repository && (await findRepositoryId(repository)),
          }),
        ),
      );
    },
  );

  server.registerTool(
    "dismiss_guideline_proposal",
    {
      description:
        "Dismiss a rule Claude proposed. Returns the remaining ones as list_guideline_proposals does.",
      inputSchema: { id: z.string() },
    },
    async ({ id }) => {
      await dismissGuidelineProposal(id);
      return json(await listProposals());
    },
  );

  server.registerTool(
    "discuss_guideline_proposal",
    {
      description:
        "Send Claude a message about a rule it proposed. Claude answers in the background and can change the rule: list_guideline_proposals shows its answer once the discussion turn's status is no longer RUNNING. Returns the rule as list_guideline_proposals does.",
      inputSchema: { id: z.string(), message: z.string() },
    },
    async ({ id, message }) => {
      await discussRule(id, message);
      return json(
        proposalSummary(
          await db.guidelineProposal.findUniqueOrThrow({
            where: { id },
            include: PROPOSAL_INCLUDE,
          }),
        ),
      );
    },
  );

  return server;
};

const mcpRouter = express.Router();

// No auth (local app): refuse requests whose Host isn't localhost, so a web page can't reach it through DNS rebinding
mcpRouter.use(localhostHostValidation(), express.json());

mcpRouter.post("/", async (request, response) => {
  const server = buildServer();
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
  });
  response.on("close", () => {
    void transport.close();
    void server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(request, response, request.body);
});

export default mcpRouter;
