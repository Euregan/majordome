import path from "node:path";

// Clones, worktrees and run context live here (mounted from ./data in docker-compose)
export const DATA_DIR = path.resolve(process.env.DATA_DIR ?? "../data");

export const repoDir = (owner: string, name: string) => path.join(DATA_DIR, "repos", owner, `${name}.git`);
export const worktreeDir = (itemId: string) => path.join(DATA_DIR, "worktrees", itemId);
// Files Claude may read but that are not part of the repository (CI logs, PR threads)
export const contextDir = (itemId: string) => path.join(DATA_DIR, "context", itemId);
