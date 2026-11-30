import express from "express";
import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { localhostHostValidation } from "@modelcontextprotocol/sdk/server/middleware/hostHeaderValidation.js";
import { db } from "../database";
import { dismiss } from "../actions";
import { toProposal } from "../proposal";
import { worktreeDiff } from "../git";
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
  reasons: item.reasons.filter((reason) => reason !== OUTDATED),
  outdated: item.reasons.includes(OUTDATED),
  error: item.error,
  // Approving (commit, push, post) only happens in the web app
  review: `${WEB_URL}/items/${item.id}`,
});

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
    async ({ id }) => {
      const item = await findItem(id);
      return json({
        ...summary(item),
        proposal: item.proposal ? toProposal(item.proposal) : null,
        changedFiles: (await worktreeDiff(id)).map(
          (file) => `${file.status} ${file.path}`,
        ),
      });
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
