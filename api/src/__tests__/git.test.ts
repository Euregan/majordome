import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

const data = mkdtempSync(path.join(tmpdir(), "majordome-"));
process.env.DATA_DIR = data;

const sh = (cwd: string, ...args: Array<string>) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8" });

describe("worktreeDiff", () => {
  let worktreeDiff: typeof import("../git").worktreeDiff;

  beforeAll(async () => {
    ({ worktreeDiff } = await import("../git"));
  });

  const repo = (id: string) => {
    const dir = path.join(data, "worktrees", id);
    mkdirSync(dir, { recursive: true });
    mkdirSync(path.join(data, "context", id), { recursive: true });
    sh(dir, "init", "-q", "-b", "main");
    writeFileSync(path.join(dir, "a.txt"), "one\ntwo\n");
    sh(dir, "add", ".");
    sh(dir, "commit", "-qm", "init");
    return dir;
  };

  it("lists modified and untracked files without staging", async () => {
    const dir = repo("plain");
    writeFileSync(path.join(dir, "a.txt"), "one\n2\n");
    writeFileSync(path.join(dir, "new.txt"), "hello\n");
    const diff = await worktreeDiff("plain");
    expect(diff.map((d) => [d.path, d.status])).toEqual([
      ["a.txt", "modified"],
      ["new.txt", "untracked"],
    ]);
    expect(diff[1].patch).toContain("+hello");
    expect(sh(dir, "diff", "--cached", "--name-only")).toBe("");
  });

  it("during a merge, shows only conflicted and touched files", async () => {
    const dir = repo("merge");
    sh(dir, "checkout", "-qb", "base");
    writeFileSync(path.join(dir, "a.txt"), "one\nbase\n");
    writeFileSync(path.join(dir, "b.txt"), "from base\n");
    sh(dir, "add", ".");
    sh(dir, "commit", "-qm", "base");
    sh(dir, "checkout", "-q", "main");
    writeFileSync(path.join(dir, "a.txt"), "one\nmine\n");
    sh(dir, "commit", "-qam", "mine");
    try {
      sh(dir, "merge", "--no-commit", "--no-ff", "base");
    } catch {
      // Conflict expected
    }
    writeFileSync(path.join(data, "context", "merge", "conflicts.json"), JSON.stringify(["a.txt"]));
    writeFileSync(path.join(dir, "a.txt"), "one\nmine and base\n");
    const diff = await worktreeDiff("merge");
    expect(diff.map((d) => d.path)).toEqual(["a.txt"]);
    expect(diff[0].patch).toContain("+mine and base");
  });
});
