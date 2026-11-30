# Majordome

Local app: watches GitHub PRs and Linear triage, runs Claude Code (Agent SDK) in per-item git worktrees, and only commits/pushes/posts after the user approves in the web app. See README.md for the architecture.

- Everything runs in docker compose (NixOS host: never install or run node tooling on the host). The api container runs as `node` (uid 1000) because Claude Code refuses bypassPermissions as root.
- Hard invariant: Claude runs never commit, stage or push, and never see the GitHub/Linear tokens (see `api/src/claude/run.ts` `claudeEnv` and `GIT_DENYLIST`, `api/src/git.ts` `authArgs`). Keep it that way.
- A READY proposal is never overwritten by the watcher (`observe` in `api/src/watcher.ts`).
- Checks: `docker compose exec api sh -c "npx tsc --noEmit && npx vitest run"` and `docker compose exec web sh -c "npx tsc -b && npx eslint ."`.
