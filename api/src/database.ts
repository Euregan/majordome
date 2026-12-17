import { PrismaClient } from "./generated/prisma";
import {
  guidelineProposalsChanged,
  itemChanged,
  itemPageChanged,
} from "./live";

const client = new PrismaClient();

/** The item a write to several rows is about, or null when it may touch any of them */
const onlyItem = (where: { id?: unknown } | undefined) =>
  typeof where?.id === "string" ? where.id : null;

/** Writes to work items, their runs, their events and the proposed rules reach the subscriptions showing them */
export const db = client.$extends({
  query: {
    workItem: {
      create: async ({ args, query }) => {
        const item = await query(args);
        itemChanged(item.id ?? null);
        return item;
      },
      update: async ({ args, query }) => {
        const item = await query(args);
        itemChanged(item.id ?? null);
        return item;
      },
      upsert: async ({ args, query }) => {
        const item = await query(args);
        itemChanged(item.id ?? null);
        return item;
      },
      delete: async ({ args, query }) => {
        const item = await query(args);
        itemChanged(item.id ?? null);
        return item;
      },
      createMany: async ({ args, query }) => {
        const result = await query(args);
        itemChanged(null);
        return result;
      },
      updateMany: async ({ args, query }) => {
        const result = await query(args);
        itemChanged(onlyItem(args.where));
        return result;
      },
      deleteMany: async ({ args, query }) => {
        const result = await query(args);
        itemChanged(onlyItem(args.where));
        return result;
      },
    },
    // A discussion about a proposed rule shows with the rule, wherever the rule is listed
    run: {
      create: async ({ args, query }) => {
        const run = await query(args);
        itemPageChanged(run.workItemId ?? null);
        if (run.guidelineProposalId) guidelineProposalsChanged();
        return run;
      },
      update: async ({ args, query }) => {
        const run = await query(args);
        itemPageChanged(run.workItemId ?? null);
        if (run.guidelineProposalId) guidelineProposalsChanged();
        return run;
      },
      updateMany: async ({ args, query }) => {
        const result = await query(args);
        itemPageChanged(null);
        return result;
      },
    },
    runEvent: {
      create: async ({ args, query }) => {
        const event = await query(args);
        const run = await client.run.findUniqueOrThrow({
          where: { id: event.runId },
          select: { workItemId: true },
        });
        itemPageChanged(run.workItemId);
        return event;
      },
    },
    guidelineProposal: {
      create: async ({ args, query }) => {
        const proposal = await query(args);
        guidelineProposalsChanged();
        return proposal;
      },
      update: async ({ args, query }) => {
        const proposal = await query(args);
        guidelineProposalsChanged();
        return proposal;
      },
      delete: async ({ args, query }) => {
        const proposal = await query(args);
        guidelineProposalsChanged();
        return proposal;
      },
    },
    guideline: {
      // Deleting a guideline deletes the proposals to rewrite it
      delete: async ({ args, query }) => {
        const guideline = await query(args);
        guidelineProposalsChanged();
        return guideline;
      },
    },
    repository: {
      // Deleting a repository deletes its items, and the rules proposed for it or from them
      delete: async ({ args, query }) => {
        const repository = await query(args);
        itemChanged(null);
        guidelineProposalsChanged();
        return repository;
      },
    },
  },
});
