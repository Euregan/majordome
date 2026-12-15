import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";

const data = mkdtempSync(path.join(tmpdir(), "majordome-"));
process.env.DATA_DIR = data;

const sh = (cwd: string, ...args: Array<string>) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], {
    cwd,
    encoding: "utf8",
  });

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
    writeFileSync(
      path.join(data, "context", "merge", "conflicts.json"),
      JSON.stringify(["a.txt"]),
    );
    writeFileSync(path.join(dir, "a.txt"), "one\nmine and base\n");
    const diff = await worktreeDiff("merge");
    expect(diff.map((d) => d.path)).toEqual(["a.txt"]);
    expect(diff[0].patch).toContain("+mine and base");
  });
});

describe("worktreeDiffStat", () => {
  const setup = async (id: string) => {
    const { worktreeDiffStat } = await import("../git");
    const dir = path.join(data, "worktrees", id);
    mkdirSync(dir, { recursive: true });
    mkdirSync(path.join(data, "context", id), { recursive: true });
    sh(dir, "init", "-q", "-b", "main");
    writeFileSync(path.join(dir, "a.txt"), "one\ntwo\nthree\n");
    sh(dir, "add", ".");
    sh(dir, "commit", "-qm", "init");
    return { dir, stat: () => worktreeDiffStat(id) };
  };

  it("counts the lines of tracked and untracked changes", async () => {
    const { dir, stat } = await setup("stat-plain");
    writeFileSync(path.join(dir, "a.txt"), "one\n2\n");
    writeFileSync(path.join(dir, "new.txt"), "hello\nworld");
    writeFileSync(path.join(dir, "empty.txt"), "");
    expect(await stat()).toEqual({ files: 3, additions: 3, deletions: 2 });
  });

  it("counts a binary file without lines", async () => {
    const { dir, stat } = await setup("stat-binary");
    writeFileSync(path.join(dir, "image.bin"), Buffer.from([0, 1, 2, 0]));
    sh(dir, "add", ".");
    sh(dir, "commit", "-qm", "binary");
    writeFileSync(path.join(dir, "image.bin"), Buffer.from([0, 3, 0]));
    writeFileSync(path.join(dir, "other.bin"), Buffer.from([0, 4]));
    expect(await stat()).toEqual({ files: 2, additions: 0, deletions: 0 });
  });

  it("during a merge, counts only conflicted and touched files", async () => {
    const { dir, stat } = await setup("stat-merge");
    sh(dir, "checkout", "-qb", "base");
    writeFileSync(path.join(dir, "a.txt"), "one\nbase\nthree\n");
    writeFileSync(path.join(dir, "b.txt"), "from\nbase\n");
    sh(dir, "add", ".");
    sh(dir, "commit", "-qm", "base");
    sh(dir, "checkout", "-q", "main");
    writeFileSync(path.join(dir, "a.txt"), "one\nmine\nthree\n");
    sh(dir, "commit", "-qam", "mine");
    try {
      sh(dir, "merge", "--no-commit", "--no-ff", "base");
    } catch {
      // Conflict expected
    }
    writeFileSync(
      path.join(data, "context", "stat-merge", "conflicts.json"),
      JSON.stringify(["a.txt"]),
    );
    writeFileSync(path.join(dir, "a.txt"), "one\nmine and base\nthree\n");
    expect(await stat()).toEqual({ files: 1, additions: 1, deletions: 1 });
  });

  it("is undefined without a worktree", async () => {
    const { worktreeDiffStat } = await import("../git");
    expect(await worktreeDiffStat("no-worktree")).toBeUndefined();
  });
});

describe("discardHunk", () => {
  const setup = async (id: string) => {
    const { discardHunk, worktreeDiff } = await import("../git");
    const dir = path.join(data, "worktrees", id);
    mkdirSync(path.join(data, "context", id), { recursive: true });
    mkdirSync(dir, { recursive: true });
    const lines = Array.from({ length: 30 }, (_, index) => `line ${index + 1}`);
    const write = (name: string, content: string) =>
      writeFileSync(path.join(dir, name), content);
    const withLines = (changes: Record<number, string>) =>
      lines.map((line, index) => changes[index + 1] ?? line).join("\n") + "\n";
    write("a.txt", withLines({}));
    sh(dir, "init", "-q", "-b", "main");
    sh(dir, "add", ".");
    sh(dir, "commit", "-qm", "init");
    return {
      dir,
      write,
      withLines,
      read: (name: string) => readFileSync(path.join(dir, name), "utf8"),
      diff: () => worktreeDiff(id),
      hunks: async (name: string) =>
        (await worktreeDiff(id))
          .find((file) => file.path === name)!
          .patch.split(/(?<=\n)(?=@@ )/)
          .slice(1),
      discard: (name: string, hunk: string) => discardHunk(id, name, hunk),
    };
  };

  it("takes out one hunk and leaves the others, without staging", async () => {
    const { dir, write, withLines, read, hunks, discard } =
      await setup("discard-one");
    write(
      "a.txt",
      withLines({ 2: "first\nand more", 15: "second", 28: "third" }),
    );
    await discard("a.txt", (await hunks("a.txt"))[1]);
    expect(read("a.txt")).toBe(
      withLines({ 2: "first\nand more", 28: "third" }),
    );
    expect(sh(dir, "diff", "--cached", "--name-only")).toBe("");
    for (const hunk of (await hunks("a.txt")).reverse())
      await discard("a.txt", hunk);
    expect(sh(dir, "status", "--porcelain")).toBe("");
  });

  it("restores a file without a trailing newline", async () => {
    const { dir, write, read, hunks, discard } = await setup("discard-newline");
    write("b.txt", "one\ntwo");
    sh(dir, "add", ".");
    sh(dir, "commit", "-qm", "b");
    write("b.txt", "one\n2\n");
    await discard("b.txt", (await hunks("b.txt"))[0]);
    expect(read("b.txt")).toBe("one\ntwo");
  });

  it("discards a hunk of a file whose name has spaces", async () => {
    const { dir, write, read, hunks, discard } = await setup("discard-spaces");
    write("my file.txt", "one\n");
    sh(dir, "add", ".");
    sh(dir, "commit", "-qm", "spaces");
    write("my file.txt", "two\n");
    await discard("my file.txt", (await hunks("my file.txt"))[0]);
    expect(read("my file.txt")).toBe("one\n");
  });

  it("keeps the file's mode change", async () => {
    const { dir, write, withLines, read, hunks, discard } =
      await setup("discard-mode");
    write("a.txt", withLines({ 2: "first", 28: "third" }));
    chmodSync(path.join(dir, "a.txt"), 0o755);
    await discard("a.txt", (await hunks("a.txt"))[0]);
    expect(read("a.txt")).toBe(withLines({ 28: "third" }));
    expect(statSync(path.join(dir, "a.txt")).mode & 0o111).not.toBe(0);
  });

  it("brings back a deleted file", async () => {
    const { dir, withLines, read, hunks, discard, diff } =
      await setup("discard-deleted");
    rmSync(path.join(dir, "a.txt"));
    await discard("a.txt", (await hunks("a.txt"))[0]);
    expect(read("a.txt")).toBe(withLines({}));
    expect(await diff()).toEqual([]);
  });

  it("deletes a new file", async () => {
    const { dir, write, hunks, discard, diff } = await setup("discard-new");
    write("new.txt", "no trailing newline");
    await discard("new.txt", (await hunks("new.txt"))[0]);
    expect(existsSync(path.join(dir, "new.txt"))).toBe(false);
    expect(await diff()).toEqual([]);
  });

  it("refuses a hunk that has changed since it was shown", async () => {
    const { write, withLines, read, hunks, discard } =
      await setup("discard-stale");
    write("a.txt", withLines({ 2: "first" }));
    const [hunk] = await hunks("a.txt");
    write("a.txt", withLines({ 2: "edited since" }));
    await expect(discard("a.txt", hunk)).rejects.toThrow("has changed");
    expect(read("a.txt")).toBe(withLines({ 2: "edited since" }));
  });

  it("refuses a file that isn't among the changes", async () => {
    const { write, withLines, hunks, discard } = await setup("discard-outside");
    write("a.txt", withLines({ 2: "first" }));
    const [hunk] = await hunks("a.txt");
    await expect(discard("../discard-outside/a.txt", hunk)).rejects.toThrow(
      "has changed",
    );
  });

  it("refuses to undo what a merge brings in from the base", async () => {
    const { dir, write, withLines, read, hunks, discard } =
      await setup("discard-merge");
    sh(dir, "checkout", "-qb", "base");
    write("a.txt", withLines({ 2: "base", 28: "also base" }));
    sh(dir, "commit", "-qam", "base");
    sh(dir, "checkout", "-q", "main");
    write("a.txt", withLines({ 2: "mine" }));
    sh(dir, "commit", "-qam", "mine");
    expect(() => sh(dir, "merge", "--no-commit", "--no-ff", "base")).toThrow();
    writeFileSync(
      path.join(data, "context", "discard-merge", "conflicts.json"),
      JSON.stringify(["a.txt"]),
    );
    const resolved = withLines({ 2: "mine and base", 28: "also base" });
    write("a.txt", resolved);
    await expect(discard("a.txt", (await hunks("a.txt"))[0])).rejects.toThrow(
      "merged file",
    );
    expect(read("a.txt")).toBe(resolved);
  });
});

describe("prepareWorktree", () => {
  const setup = (id: string) => {
    const upstream = mkdtempSync(path.join(tmpdir(), "upstream-"));
    const write = (content: string) =>
      writeFileSync(path.join(upstream, "a.txt"), content);
    sh(upstream, "init", "-q", "-b", "main");
    write("one\n");
    sh(upstream, "add", ".");
    sh(upstream, "commit", "-qm", "init");
    sh(upstream, "checkout", "-qb", "feature");
    write("one\nfeature\n");
    sh(upstream, "commit", "-qam", "feature");
    sh(upstream, "checkout", "-q", "main");
    write("one\nmain\n");
    sh(upstream, "commit", "-qam", "main");
    const repo = { owner: "local", name: id };
    mkdirSync(path.join(data, "repos", repo.owner), { recursive: true });
    sh(
      path.join(data, "repos", repo.owner),
      "clone",
      "-q",
      "--bare",
      upstream,
      `${id}.git`,
    );
    // Like a machine with no git identity configured
    vi.stubEnv("GIT_CONFIG_GLOBAL", "/dev/null");
    vi.stubEnv("GIT_CONFIG_COUNT", "1");
    vi.stubEnv("GIT_CONFIG_KEY_0", "user.useConfigOnly");
    vi.stubEnv("GIT_CONFIG_VALUE_0", "true");
    onTestFinished(() => {
      vi.unstubAllEnvs();
    });
    return { repo, worktree: path.join(data, "worktrees", id) };
  };

  it("leaves the base's conflicts in the worktree for Claude", async () => {
    const { repo, worktree } = setup("prepare-conflict");
    const { prepareWorktree } = await import("../git");
    const prepared = await prepareWorktree(
      "prepare-conflict",
      repo,
      { kind: "branch", branch: "feature", mergeBase: "main" },
      { token: "unused" },
    );
    expect(prepared.conflicts).toEqual(["a.txt"]);
    expect(readFileSync(path.join(worktree, "a.txt"), "utf8")).toContain(
      "<<<<<<<",
    );
    expect(sh(worktree, "rev-parse", "MERGE_HEAD").trim()).toBe(
      sh(worktree, "rev-parse", "origin/main").trim(),
    );
  });
});

describe("splitPatch", () => {
  it("splits a multi-file diff and reads each file's status", async () => {
    const { splitPatch } = await import("../git");
    const diff = [
      "diff --git a/a.ts b/a.ts",
      "index 1..2 100644",
      "--- a/a.ts",
      "+++ b/a.ts",
      "@@ -1 +1 @@",
      "-old",
      "+new",
      "diff --git a/new.ts b/new.ts",
      "new file mode 100644",
      "--- /dev/null",
      "+++ b/new.ts",
      "@@ -0,0 +1 @@",
      "+hello",
      "diff --git a/gone.ts b/gone.ts",
      "deleted file mode 100644",
      "--- a/gone.ts",
      "+++ /dev/null",
      "@@ -1 +0,0 @@",
      "-bye",
      "",
    ].join("\n");
    expect(splitPatch(diff).map((f) => [f.path, f.status])).toEqual([
      ["a.ts", "modified"],
      ["new.ts", "added"],
      ["gone.ts", "deleted"],
    ]);
  });
});

describe("localCheckout", () => {
  const setup = () => {
    const clone = (url: string) => {
      const dir = mkdtempSync(path.join(tmpdir(), "checkout-"));
      sh(dir, "init", "-q");
      sh(dir, "remote", "add", "origin", url);
      return dir;
    };
    const lookalike = clone("git@github.com:xbuttersolutions/allgravy.git");
    const ours = clone("https://github.com/ButterSolutions/allgravy.git");
    process.env.LOCAL_CHECKOUTS = [lookalike, "/nonexistent", ours].join(":");
    return { ours };
  };

  it("finds the clone whose origin is the repository", async () => {
    const { ours } = setup();
    const { localCheckout } = await import("../git");
    expect(
      await localCheckout({ owner: "buttersolutions", name: "allgravy" }),
    ).toBe(ours);
    expect(
      await localCheckout({ owner: "buttersolutions", name: "other" }),
    ).toBeNull();
  });
});
