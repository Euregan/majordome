# Majordome

A local butler for your pull requests. Majordome watches GitHub and Linear, runs Claude Code on your machine whenever something needs doing, and lays the result out for you to review. Nothing is committed, pushed or posted until you approve it.

| It watches                                                                                                                | Claude Code prepares                                                     | When you approve, Majordome                                                                                                           |
| ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| **Your PRs**: unresolved review threads, new comments, failing CI, merge conflicts                                        | Code changes in a worktree + a commit message + replies for each thread  | Commits in your name, pushes, posts the replies, resolves the threads you ticked                                                      |
| **PRs where you're a requested reviewer**, or a GitHub team you pick (the team or one of its members), on every new push  | A review: verdict, summary, inline comments (read-only, no file changes) | Submits the review                                                                                                                    |
| **Your Linear teams' triage queue**                                                                                       | A fix on Linear's branch name for the issue, + PR title and description  | Commits, pushes, opens a PR with the GitHub team named like the Linear team as reviewers; the PR then replaces the issue in the inbox |
| **Anything you add by hand**: any PR (yours, or anyone's to review) or any Linear issue, from the inbox or the MCP server | Same as above, by kind                                                   | Same as above; it's tracked until the PR is merged or closed, the issue done, or you stop tracking it                                 |

On your PRs, each comment is tagged with what Claude did about it (fixed, answered, dismissed, or no reply), with an overview of them all above the threads; a dismissed thread is set to be resolved along with the reply.

In the web app you can edit every reply, comment and message before approving, discard hunks of the changes to your PR, open the worktree in your editor to tweak the code, ask Claude to revise with feedback (it resumes the same session), discuss a review thread, a comment in the conversation or a hunk of the changes with Claude (in that same session: it answers, and can change the code, its replies and the commit message), or dismiss.

The item you open shows beside the inbox list. `j`/`k` move between items, `e` twice dismisses a proposal, `o` opens the PR or issue, and `Esc` closes the item or leaves a text field. Approving or dismissing moves on to the next item that needs your review.

**Guidelines** (web app → Guidelines) are appended to Claude Code's system prompt, on top of each repository's own `CLAUDE.md`. Scope each one to all work or one kind (my PRs / reviews / triage), and to all repositories or one.

You rarely write them by hand. When your feedback on a proposal (a revision request, a message in a discussion, your reason for removing a review comment) is how you want things done every time, Claude proposes a rule with its answer: a new guideline, or a rewrite of one you have, saved only when you click. Before you do, you can discuss it with Claude: it answers, and rewrites the rule when the discussion calls for it. On someone else's PR, the "+" next to a line of the diff adds a comment of your own to the review: once you submit it, Claude reads what you wrote that it had not raised and proposes rules from it. Each reply and inline comment shows the guidelines Claude applied to it, and each of those opens for editing right there.

## Running it

```sh
cp .env.example .env   # then paste a token from `claude setup-token` (or set ANTHROPIC_API_KEY)
# Dependencies and generated code, installed inside Linux so the native bindings match the containers
docker run --rm -v "$PWD":/w -w /w node:24 sh -c "corepack enable && CI=true pnpm install"
docker run --rm -v "$PWD":/w -w /w/api node:24 sh -c "npx prisma generate && npx enodia"
docker run --rm -v "$PWD":/w -w /w/web node:24 npx enodia
docker compose up
```

Git clones, fetches and pushes over SSH, with the keys of the ssh-agent in the shell you run `docker compose up` from (its `SSH_AUTH_SOCK` is mounted into the api container): add your GitHub key to it first. If the agent restarts, run `docker compose up -d --force-recreate api` to mount its new socket.

The api applies pending database migrations each time it starts. After pulling changes, run the three `docker run` lines again, then `docker compose restart api`.

Open http://localhost:5180 → Settings:

1. **GitHub**: a personal access token for the API (classic with `repo` + `user:email`, or fine-grained with read/write pull requests, read contents, checks and actions). Watching teams takes `read:org` too (fine-grained: read on the organization's members).
2. **Repositories** to watch, and for each the CI jobs to ignore: their failures count as passing, so they don't make a PR need work and Claude isn't asked to fix them.
3. **GitHub teams** (optional): other people's PRs in those repositories that ask one of these teams, or one of its members, for a review are reviewed like the ones that ask you. Members count because GitHub's code review assignment swaps a team's request for some of its members'. Each item says who was asked.
4. **Linear** (optional): a personal API key, then tick the teams to watch and the repository each team's fixes go to.

Both ports listen on 127.0.0.1 only; there's no login.

### claude.ai connectors

A `claude setup-token` token only grants inference, so runs can't use your claude.ai connectors (Snowflake, Notion, ...) with it. To give them some, sign Majordome's Claude Code in once, then name the connectors runs may use in `.env`:

```sh
docker compose exec api sh -c 'HOME="$DATA_DIR/claude-home" node_modules/@anthropic-ai/claude-agent-sdk/../claude-agent-sdk-linux-x64/claude auth login'
echo CLAUDE_CONNECTORS=Snowflake >> .env
docker compose up -d api
```

The login takes over from `CLAUDE_CODE_OAUTH_TOKEN` and `ANTHROPIC_API_KEY`. Runs skip permission prompts and read other people's comments, so every other connector of the account is refused to them. `CLAUDE_CONNECTORS=*` gives them all.

### MCP server

The api serves an MCP server at http://localhost:3100/mcp, to add, list, inspect, re-run, dismiss and stop tracking items from Claude Code, to edit the replies and inline review comments a proposal would post, and to manage the guidelines and the rules Claude proposes (save, dismiss, discuss). Approving (commit, push, post) stays in the web app.

```sh
claude mcp add --scope user --transport http majordome http://localhost:3100/mcp
```

## How it works

The stack is a pnpm workspace sharing one GraphQL schema (`schema.graphql`):

- **api/**: Express 5 + [enodia](https://github.com/euregan/enodia) GraphQL + Prisma (Postgres) + the [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk)
- **web/**: Vite + React 19 + vanilla-extract + wouter, with the enodia-generated hooks

| File                        | Role                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `api/src/watcher.ts`        | Polls GitHub (search API) and Linear every minute. Each item gets a fingerprint of what needs doing (thread ids, failing checks, conflict, head sha); a new fingerprint queues a Claude run. A proposal waiting for you is re-run on new activity, unless you've edited it or its worktree: then it's flagged with "New activity" instead. Items added by hand are fetched one by one. Watched GitHub teams' review requests are read off the repositories' open PRs; a review Claude prepared on one, that you started on, outlasts the request. A PR whose Linear tickets were all canceled is dropped like a merged one, and a prepared triage fix once its ticket is done or canceled; dropping an item deletes its worktree. |
| `api/src/scheduler.ts`      | Starts queued runs, 2 at a time by default                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `api/src/live.ts`           | Keeps the web app in sync through GraphQL subscriptions. The Prisma client (`api/src/database.ts`) reports every write to an item, its runs, their events and the proposed rules; an open item page also follows its worktree, which you can edit by hand or from a resumed session                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `api/src/claude/run.ts`     | Prepares the worktree, runs Claude Code, stores the structured proposal                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `api/src/claude/prompts.ts` | Task prompts, the rules appended to the system prompt, output JSON schemas, context files (PR threads, CI log tails, Linear issue)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `api/src/git.ts`            | One bare clone per repository, one worktree per item, diffs, commit & push                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `api/src/actions.ts`        | Approval: commit/push, replies, thread resolution, reviews, triage PRs                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `api/src/http/mcp.ts`       | The MCP server (stateless, localhost Host header only)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

Under `data/` (gitignored): `repos/` (bare clones), `worktrees/<item>` (where Claude works), `context/<item>` (files Claude reads), `claude-home/` (Claude Code's sessions, so revisions can resume).

### Keeping Claude's hands off git

- Git authenticates over SSH through your ssh-agent, whose socket only Majordome's own git commands are pointed at, and the GitHub token only goes to the API. Claude's process gets a minimal environment (no database URL, no `SSH_AUTH_SOCK`, no tokens other than its own). The socket is still in the container, so this keeps the agent from being handed to Claude, not from a run that goes looking for it.
- `git commit/add/push/reset/checkout/merge/...` and `gh` are in Claude Code's disallowed tools, and the system prompt says why. After each run Majordome undoes any commit and unstages everything anyway.
- Reviews run with Edit/Write disabled.
- For merge conflicts, Majordome itself runs `git merge --no-commit origin/<base>` before Claude starts; Claude resolves the markers, and the merge commit is made on approval.
- Claude Code runs with permission prompts bypassed (nobody is there to answer them), inside the api container as a non-root user. It loads the repository's project settings and `CLAUDE.md`, not your machine's user settings.

## Development

Install dependencies from inside a container (`docker run --rm -v "$PWD":/w -w /w node:24 sh -c "corepack enable && pnpm install"`, then `chown` back): installing on the NixOS host skips the glibc native bindings that Vite/Prisma need.

Generated files (`api/src/graphql.ts`, `api/src/generated/`, `web/src/api.ts`) are gitignored.

- After changing `schema.graphql`: `docker compose exec api npx enodia` and `docker compose exec web npx enodia`
- `patches/enodia.patch` makes enodia stop a subscription as soon as the web app leaves it, rather than on its next update: drop it once enodia does that itself
- After changing `api/prisma/schema.prisma`: `docker compose exec api npx prisma migrate dev --name <name>`
- Checks: `docker compose exec api sh -c "npx tsc --noEmit && npx vitest run"`, `docker compose exec web sh -c "npx tsc -b && npx eslint ."`
