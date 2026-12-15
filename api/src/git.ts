import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { contextDir, repoDir, worktreeDir } from "./paths";

const run = promisify(execFile);

export type GitAuth = { token: string };

/**
 * The GitHub token is passed per command as an HTTP header, never written to
 * the repository config, so Claude (which runs in the worktrees) can't read it.
 */
const authArgs = (auth?: GitAuth) =>
  auth
    ? [
        "-c",
        "credential.helper=",
        "-c",
        `http.https://github.com/.extraheader=AUTHORIZATION: basic ${Buffer.from(`x-access-token:${auth.token}`).toString("base64")}`,
      ]
    : [];

type GitOptions = { auth?: GitAuth; allowFailure?: boolean; input?: string };

export function git(
  cwd: string,
  args: Array<string>,
  options: GitOptions & { allowFailure: true },
): Promise<string | null>;
export function git(
  cwd: string,
  args: Array<string>,
  options?: GitOptions & { allowFailure?: false },
): Promise<string>;
export async function git(
  cwd: string,
  args: Array<string>,
  options: GitOptions = {},
): Promise<string | null> {
  try {
    const running = run("git", [...authArgs(options.auth), ...args], {
      cwd,
      maxBuffer: 64 * 1024 * 1024,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    });
    if (options.input !== undefined) running.child.stdin?.end(options.input);
    return (await running).stdout;
  } catch (error) {
    if (options.allowFailure) return null;
    const { stderr, message } = error as { stderr?: string; message: string };
    throw new Error(`git ${args[0]} failed: ${stderr?.trim() || message}`);
  }
}

type Repo = { owner: string; name: string };

// Runs start in parallel: without this, a run that finds the clone directory while another
// run is still cloning fetches before the refspec is set, and origin/<branch> doesn't exist
const cloneLocks = new Map<string, Promise<unknown>>();

const syncClone = async (dir: string, repo: Repo, auth: GitAuth) => {
  if (!existsSync(dir)) {
    await mkdir(path.dirname(dir), { recursive: true });
    await git(
      path.dirname(dir),
      [
        "clone",
        "--bare",
        `https://github.com/${repo.owner}/${repo.name}.git`,
        dir,
      ],
      { auth },
    );
  }
  // Bare clones map branches to refs/heads; track them as remote branches instead,
  // so the local branches used by worktrees don't clash with fetches
  await git(dir, [
    "config",
    "remote.origin.fetch",
    "+refs/heads/*:refs/remotes/origin/*",
  ]);
  await git(dir, ["fetch", "origin", "--prune"], { auth });
  return dir;
};

/** A bare clone per repository, shared by the items' worktrees */
export const ensureClone = (repo: Repo, auth: GitAuth) => {
  const dir = repoDir(repo.owner, repo.name);
  const synced = (cloneLocks.get(dir) ?? Promise.resolve())
    .catch(() => undefined)
    .then(() => syncClone(dir, repo, auth));
  cloneLocks.set(dir, synced);
  return synced;
};

/** The user's own clone of a repository, among the directories listed in LOCAL_CHECKOUTS */
export const localCheckout = async (repo: Repo) => {
  const slug = `${repo.owner}/${repo.name}`.toLowerCase();
  for (const dir of (process.env.LOCAL_CHECKOUTS ?? "")
    .split(":")
    .filter(Boolean)) {
    const url = (
      await git(dir, ["remote", "get-url", "origin"], { allowFailure: true })
    )
      ?.trim()
      .toLowerCase()
      .replace(/\.git$/, "");
    if (url?.endsWith(`/${slug}`) || url?.endsWith(`:${slug}`)) return dir;
  }
  return null;
};

const resetWorktree = async (worktree: string, target: string) => {
  await git(worktree, ["merge", "--abort"], { allowFailure: true });
  await git(worktree, ["reset", "--hard", target]);
  await git(worktree, ["clean", "-fd"]);
};

const addOrReset = async (
  clone: string,
  worktree: string,
  target: string,
  branch: string | null,
) => {
  if (existsSync(path.join(worktree, ".git"))) {
    if (branch)
      await git(worktree, ["checkout", "-B", branch, target], {
        allowFailure: true,
      });
    await resetWorktree(worktree, target);
    return;
  }
  await rm(worktree, { recursive: true, force: true });
  await git(clone, ["worktree", "prune"]);
  await mkdir(path.dirname(worktree), { recursive: true });
  await git(
    clone,
    branch
      ? ["worktree", "add", "--force", "-B", branch, worktree, target]
      : ["worktree", "add", "--force", "--detach", worktree, target],
  );
};

export type WorktreeSpec =
  // The user's own PR: work on its branch, optionally merging the base to resolve conflicts
  | { kind: "branch"; branch: string; mergeBase?: string }
  // Someone else's PR (possibly from a fork): a detached checkout of its head
  | { kind: "pull"; number: number }
  // A new branch from the default branch, for a triage fix
  | { kind: "new-branch"; branch: string; from: string };

export type PreparedWorktree = { path: string; conflicts: Array<string> };

const CONFLICTS_FILE = "conflicts.json";

/** Checks out a clean worktree for an item, discarding any previous proposal */
export const prepareWorktree = async (
  itemId: string,
  repo: Repo,
  spec: WorktreeSpec,
  auth: GitAuth,
): Promise<PreparedWorktree> => {
  const clone = await ensureClone(repo, auth);
  const worktree = worktreeDir(itemId);
  const context = contextDir(itemId);
  await rm(context, { recursive: true, force: true });
  await mkdir(context, { recursive: true });

  let conflicts: Array<string> = [];

  if (spec.kind === "pull") {
    const ref = `refs/majordome/pr-${spec.number}`;
    await git(clone, ["fetch", "origin", `+pull/${spec.number}/head:${ref}`], {
      auth,
    });
    await addOrReset(clone, worktree, ref, null);
  } else if (spec.kind === "branch") {
    await addOrReset(clone, worktree, `origin/${spec.branch}`, spec.branch);
    if (spec.mergeBase) {
      // Leaves conflict markers for Claude; Majordome commits the merge on approval, as the user.
      // git merge refuses to start without an identity, even with --no-commit.
      await git(worktree, [
        "-c",
        "user.name=Majordome",
        "-c",
        "user.email=majordome@localhost",
        "merge",
        "--no-commit",
        "--no-ff",
        `origin/${spec.mergeBase}`,
      ]).catch(async (error) => {
        // A conflict fails the merge but leaves it in progress
        if (
          (await git(worktree, ["rev-parse", "-q", "--verify", "MERGE_HEAD"], {
            allowFailure: true,
          })) === null
        )
          throw error;
      });
      conflicts = (
        await git(worktree, ["diff", "--name-only", "--diff-filter=U"])
      )
        .split("\n")
        .filter(Boolean);
    }
  } else {
    await addOrReset(clone, worktree, `origin/${spec.from}`, spec.branch);
  }

  await writeFile(
    path.join(context, CONFLICTS_FILE),
    JSON.stringify(conflicts),
  );
  return { path: worktree, conflicts };
};

export type FileDiff = { path: string; status: string; patch: string };

const untrackedPatch = async (worktree: string, file: string) => {
  const content = await readFile(path.join(worktree, file), "utf8").catch(
    () => "",
  );
  if (content.includes("\0")) return `Binary file ${file}`;
  const lines = content.split("\n");
  if (lines.at(-1) === "") lines.pop();
  return [
    `--- /dev/null`,
    `+++ b/${file}`,
    `@@ -0,0 +1,${lines.length} @@`,
    ...lines.map((line) => `+${line}`),
  ].join("\n");
};

/**
 * The files changed in the worktree since HEAD. During a merge, only the files that
 * conflicted or that Claude changed afterwards, not everything the base brings in.
 */
const changedFiles = async (itemId: string) => {
  const worktree = worktreeDir(itemId);
  const merging =
    (await git(worktree, ["rev-parse", "-q", "--verify", "MERGE_HEAD"], {
      allowFailure: true,
    })) !== null;
  const untracked = (
    await git(worktree, ["ls-files", "--others", "--exclude-standard"])
  )
    .split("\n")
    .filter(Boolean);

  let tracked: Array<{ path: string; status: string }>;
  if (merging) {
    const conflicts: Array<string> = JSON.parse(
      await readFile(
        path.join(contextDir(itemId), CONFLICTS_FILE),
        "utf8",
      ).catch(() => "[]"),
    );
    const unstaged = (await git(worktree, ["diff", "--name-only"]))
      .split("\n")
      .filter(Boolean);
    tracked = [...new Set([...conflicts, ...unstaged])].map((file) => ({
      path: file,
      status: "merged",
    }));
  } else {
    tracked = (await git(worktree, ["diff", "HEAD", "--name-status"]))
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        const [code, ...paths] = line.split("\t");
        const status =
          { A: "added", D: "deleted", M: "modified", R: "renamed" }[code[0]] ??
          "modified";
        return { path: paths.at(-1)!, status };
      });
  }
  return { worktree, tracked, untracked };
};

const hasWorktree = (itemId: string) =>
  existsSync(path.join(worktreeDir(itemId), ".git"));

export const worktreeDiff = async (
  itemId: string,
): Promise<Array<FileDiff>> => {
  if (!hasWorktree(itemId)) return [];
  const { worktree, tracked, untracked } = await changedFiles(itemId);
  const diffs: Array<FileDiff> = [];
  for (const file of tracked) {
    diffs.push({
      ...file,
      patch: await git(worktree, ["diff", "HEAD", "--", file.path]),
    });
  }
  for (const file of untracked) {
    diffs.push({
      path: file,
      status: "untracked",
      patch: await untrackedPatch(worktree, file),
    });
  }
  return diffs;
};

/** The size of worktreeDiff, from git's counts rather than one patch per file */
export const worktreeDiffStat = async (itemId: string) => {
  if (!hasWorktree(itemId)) return undefined;
  const { worktree, tracked, untracked } = await changedFiles(itemId);
  let additions = 0;
  let deletions = 0;
  if (tracked.length > 0) {
    const numstat = await git(worktree, [
      "diff",
      "HEAD",
      "--numstat",
      "--",
      ...tracked.map((file) => file.path),
    ]);
    for (const line of numstat.split("\n").filter(Boolean)) {
      // A binary file counts as "-": a changed file, without lines
      const [added, deleted] = line.split("\t");
      additions += Number(added) || 0;
      deletions += Number(deleted) || 0;
    }
  }
  for (const file of untracked) {
    const content = await readFile(path.join(worktree, file), "utf8").catch(
      () => "",
    );
    if (content.includes("\0")) continue;
    const lines = content.split("\n");
    if (lines.at(-1) === "") lines.pop();
    additions += lines.length;
  }
  return { files: tracked.length + untracked.length, additions, deletions };
};

/** Takes one hunk, as it appears in worktreeDiff, out of the worktree's changes */
export const discardHunk = async (
  itemId: string,
  filePath: string,
  hunk: string,
) => {
  const file = (await worktreeDiff(itemId)).find(
    (diff) => diff.path === filePath,
  );
  // Not /^@@ /m, which would also match after a lone \r inside a line
  const [header, ...hunks] = (file?.patch ?? "").split(/(?<=\n)(?=@@ )/);
  if (!file || !hunks.includes(hunk))
    throw new Error("This hunk has changed since it was shown");
  // A merged file's diff includes the base's changes: undoing those would revert them on the base once the PR is merged
  if (file.status === "merged")
    throw new Error("Hunks of a merged file can't be discarded");

  const worktree = worktreeDir(itemId);
  if (file.status === "untracked") {
    await rm(path.join(worktree, filePath));
    return;
  }
  await git(worktree, ["apply", "--reverse"], {
    // A mode change belongs to the file, not to this hunk
    input: header.replace(/^(old|new) mode .*\n/gm, "") + hunk,
  });
};

/** Fingerprint of the worktree changes, to notice the user editing what Claude left */
export const worktreeHash = async (itemId: string) =>
  createHash("sha256")
    .update(JSON.stringify(await worktreeDiff(itemId)))
    .digest("hex");

export type Author = { name: string; email: string };

/** Stages everything, commits as the user and pushes. Returns false when there was nothing to commit. */
export const commitAndPush = async (
  itemId: string,
  branch: string,
  message: string,
  author: Author,
  auth: GitAuth,
) => {
  const worktree = worktreeDir(itemId);
  await git(worktree, ["add", "-A"]);

  const merging =
    (await git(worktree, ["rev-parse", "-q", "--verify", "MERGE_HEAD"], {
      allowFailure: true,
    })) !== null;
  const staged =
    (await git(worktree, ["diff", "--cached", "--name-only"])).trim() !== "";
  if (!staged && !merging) return false;

  await git(worktree, [
    "-c",
    `user.name=${author.name}`,
    "-c",
    `user.email=${author.email}`,
    "commit",
    "-m",
    message,
  ]);
  await git(worktree, ["push", "origin", `HEAD:refs/heads/${branch}`], {
    auth,
  });
  return true;
};

export const removeWorktree = async (itemId: string, repo: Repo) => {
  const clone = repoDir(repo.owner, repo.name);
  await rm(worktreeDir(itemId), { recursive: true, force: true });
  await rm(contextDir(itemId), { recursive: true, force: true });
  if (existsSync(clone))
    await git(clone, ["worktree", "prune"], { allowFailure: true });
};

/** Splits a multi-file `git diff` into one patch per file */
export const splitPatch = (diff: string): Array<FileDiff> =>
  diff
    .split(/^(?=diff --git )/m)
    .filter((chunk) => chunk.startsWith("diff --git "))
    .map((patch) => {
      const header = patch.slice(
        0,
        patch.indexOf("\n@@") === -1 ? undefined : patch.indexOf("\n@@"),
      );
      const renamed = header.match(/^rename to (.+)$/m)?.[1];
      const added = header.match(/^\+\+\+ b\/(.+)$/m)?.[1];
      const removed = header.match(/^--- a\/(.+)$/m)?.[1];
      const fromHeader = header.match(/^diff --git a\/.+ b\/(.+)$/m)?.[1];
      const status = /^new file mode/m.test(header)
        ? "added"
        : /^deleted file mode/m.test(header)
          ? "deleted"
          : renamed
            ? "renamed"
            : "modified";
      return {
        path: renamed ?? added ?? removed ?? fromHeader ?? "unknown",
        status,
        patch,
      };
    });

/** What a PR changes: its head against the merge base with its base branch */
export const pullRequestDiff = async (itemId: string, baseBranch: string) => {
  const worktree = worktreeDir(itemId);
  if (!existsSync(path.join(worktree, ".git"))) return null;
  const diff = await git(
    worktree,
    ["diff", "--no-color", `origin/${baseBranch}...HEAD`],
    { allowFailure: true },
  );
  return diff === null ? null : splitPatch(diff);
};
