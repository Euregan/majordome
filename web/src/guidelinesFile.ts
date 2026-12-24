import type { GuidelineImport, WorkItemKind } from "./api";
import { KIND_LABELS } from "./labels";

/** The export file of the guidelines: repositories are named, so it works on another install */
type GuidelinesFile = {
  majordome: "guidelines";
  version: 1;
  guidelines: GuidelineImport[];
};

export const exportGuidelines = (
  guidelines: {
    title: string;
    body: string;
    kind?: WorkItemKind | null;
    enabled: boolean;
    repository?: { owner: string; name: string } | null;
  }[],
) => {
  const file: GuidelinesFile = {
    majordome: "guidelines",
    version: 1,
    guidelines: guidelines.map((g) => ({
      title: g.title,
      body: g.body,
      kind: g.kind ?? undefined,
      repository: g.repository
        ? `${g.repository.owner}/${g.repository.name}`
        : undefined,
      enabled: g.enabled,
    })),
  };
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(file, null, 2) + "\n"], {
      type: "application/json",
    }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = `majordome-guidelines-${new Date().toISOString().slice(0, 10)}.json`;
  link.click();
  URL.revokeObjectURL(url);
};

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

/** Reads an export file, throwing with what is wrong with it */
export const parseGuidelines = (text: string): GuidelineImport[] => {
  let file: unknown;
  try {
    file = JSON.parse(text);
  } catch {
    throw new Error("This file isn't JSON.");
  }
  if (
    !isObject(file) ||
    file.majordome !== "guidelines" ||
    !Array.isArray(file.guidelines)
  )
    throw new Error("This file isn't a Majordome guidelines export.");
  if (file.version !== 1)
    throw new Error(
      `This export is version ${String(file.version)}, this Majordome only reads version 1.`,
    );
  return file.guidelines.map((g: unknown, index) => {
    const at = `Guideline ${index + 1}`;
    if (!isObject(g)) throw new Error(`${at} isn't an object.`);
    if (typeof g.title !== "string" || !g.title.trim())
      throw new Error(`${at} has no title.`);
    if (typeof g.body !== "string" || !g.body.trim())
      throw new Error(`${at} (${g.title}) has no body.`);
    if (g.kind != null && !(String(g.kind) in KIND_LABELS))
      throw new Error(
        `${at} (${g.title}) has an unknown kind: ${String(g.kind)}.`,
      );
    if (
      g.repository != null &&
      (typeof g.repository !== "string" ||
        !/^[^/\s]+\/[^/\s]+$/.test(g.repository))
    )
      throw new Error(
        `${at} (${g.title}) has a repository that isn't owner/name.`,
      );
    return {
      title: g.title,
      body: g.body,
      kind: (g.kind as WorkItemKind | null | undefined) ?? undefined,
      repository: (g.repository as string | null | undefined) ?? undefined,
      enabled: g.enabled !== false,
    };
  });
};
