import { describe, expect, it } from "vitest";
import { planGuidelineImport } from "../guidelines";

describe("planGuidelineImport", () => {
  const repositories = [{ id: "repo1", owner: "acme", name: "web" }];
  const rule = {
    title: "Commits",
    body: "Use conventional commits",
    kind: null,
    repository: null,
    enabled: true,
  };

  it("finds the repository by its name, whatever its case", () => {
    const plan = planGuidelineImport(
      [{ ...rule, repository: "Acme/Web", kind: "REVIEW_REQUEST" }],
      [],
      repositories,
    );
    expect(plan.create).toEqual([
      {
        title: "Commits",
        body: "Use conventional commits",
        kind: "REVIEW_REQUEST",
        repositoryId: "repo1",
        enabled: true,
      },
    ]);
  });

  it("leaves out the guidelines for repositories not watched here", () => {
    const plan = planGuidelineImport(
      [
        { ...rule, repository: "acme/api" },
        { ...rule, title: "Other", repository: "acme/api" },
      ],
      [],
      repositories,
    );
    expect(plan.create).toEqual([]);
    expect(plan.unknownRepositories).toEqual(["acme/api"]);
  });

  it("skips the guidelines already there or twice in the file", () => {
    const plan = planGuidelineImport(
      [
        { ...rule, body: "  Use conventional commits\n" },
        { ...rule, title: "New", enabled: false },
        { ...rule, title: "New" },
        { ...rule, repository: "acme/web" },
      ],
      [
        {
          title: "Commits",
          body: "Use conventional commits",
          kind: null,
          repositoryId: null,
        },
      ],
      repositories,
    );
    expect(
      plan.create.map((g) => [g.title, g.repositoryId, g.enabled]),
    ).toEqual([
      ["New", null, false],
      ["Commits", "repo1", true],
    ]);
    expect(plan.duplicates).toBe(2);
  });
});
