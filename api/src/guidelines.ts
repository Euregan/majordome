import { db } from "./database";
import type { WorkItemKind } from "./generated/prisma";
import { itemPageChanged } from "./live";

/** Tells the item's page about a change to the rules proposed on it */
const proposalChanged = async (runId: string) =>
  itemPageChanged(
    (await db.run.findUniqueOrThrow({ where: { id: runId } })).workItemId,
  );

/** Saves a rule Claude proposed, as the user edited it: adds the guideline, or rewrites the one it is about */
export const saveGuidelineProposal = async (
  id: string,
  data: {
    title: string;
    body: string;
    kind: WorkItemKind | null;
    repositoryId: string | null;
  },
) => {
  const proposal = await db.guidelineProposal.findUniqueOrThrow({
    where: { id },
  });
  const guideline = proposal.guidelineId
    ? await db.guideline.update({
        where: { id: proposal.guidelineId },
        data,
        include: { repository: true },
      })
    : await db.guideline.create({ data, include: { repository: true } });
  await db.guidelineProposal.delete({ where: { id } });
  await proposalChanged(proposal.runId);
  return guideline;
};

export const dismissGuidelineProposal = async (id: string) => {
  const proposal = await db.guidelineProposal.delete({ where: { id } });
  await proposalChanged(proposal.runId);
};
