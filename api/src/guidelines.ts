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

export type GuidelineImport = {
  title: string;
  body: string;
  kind?: WorkItemKind | null;
  /** owner/name, or every repository when null */
  repository?: string | null;
  enabled: boolean;
};

type GuidelineData = {
  title: string;
  body: string;
  kind: WorkItemKind | null;
  repositoryId: string | null;
  enabled: boolean;
};

const sameRule = (
  a: Omit<GuidelineData, "enabled">,
  b: Omit<GuidelineData, "enabled">,
) =>
  a.title.trim() === b.title.trim() &&
  a.body.trim() === b.body.trim() &&
  a.kind === b.kind &&
  a.repositoryId === b.repositoryId;

/**
 * Sorts the guidelines of an export file into the ones to add, the ones already there
 * (same title, body and scope, also within the file) and the repositories not watched here
 */
export const planGuidelineImport = (
  incoming: GuidelineImport[],
  existing: Omit<GuidelineData, "enabled">[],
  repositories: { id: string; owner: string; name: string }[],
) => {
  // GitHub names are case-insensitive
  const repositoryIds = new Map(
    repositories.map((r) => [`${r.owner}/${r.name}`.toLowerCase(), r.id]),
  );
  const create: GuidelineData[] = [];
  const unknownRepositories = new Set<string>();
  let duplicates = 0;
  for (const guideline of incoming) {
    const repository = guideline.repository?.trim() || null;
    const repositoryId = repository
      ? repositoryIds.get(repository.toLowerCase())
      : null;
    if (repositoryId === undefined) {
      unknownRepositories.add(repository!);
      continue;
    }
    const data: GuidelineData = {
      title: guideline.title.trim(),
      body: guideline.body.trim(),
      kind: guideline.kind ?? null,
      repositoryId,
      enabled: guideline.enabled,
    };
    if ([...existing, ...create].some((other) => sameRule(other, data))) {
      duplicates++;
      continue;
    }
    create.push(data);
  }
  return {
    create,
    duplicates,
    unknownRepositories: [...unknownRepositories].sort(),
  };
};

export const importGuidelines = async (incoming: GuidelineImport[]) => {
  const [existing, repositories] = await Promise.all([
    db.guideline.findMany(),
    db.repository.findMany(),
  ]);
  const { create, duplicates, unknownRepositories } = planGuidelineImport(
    incoming,
    existing,
    repositories,
  );
  if (create.length > 0) await db.guideline.createMany({ data: create });
  return { imported: create.length, duplicates, unknownRepositories };
};

export const dismissGuidelineProposal = async (id: string) => {
  const proposal = await db.guidelineProposal.delete({ where: { id } });
  await proposalChanged(proposal.runId);
};
