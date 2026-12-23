import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import {
  query,
  type Options,
  type SDKMessage,
} from "@anthropic-ai/claude-agent-sdk";
import { db } from "../database";
import type { Repository, Run, WorkItem } from "../generated/prisma";
import {
  git,
  localCheckout,
  prepareWorktree,
  worktreeDiff,
  worktreeHash,
  type WorktreeSpec,
} from "../git";
import { DATA_DIR, contextDir, worktreeDir } from "../paths";
import { lastReview, type PullSnapshot } from "../github/pulls";
import {
  applyDiscussion,
  applyReviewDiscussion,
  proposalFromClaude,
  ruleProposals,
  toProposal,
  unescapeOutput,
  type RuleProposal,
} from "../proposal";
import { getSetting, SETTINGS } from "../settings";
import {
  BASE_RULES,
  buildTask,
  DISCUSSION_SCHEMA,
  discussionTask,
  guidelinesFor,
  OUTPUT_SCHEMAS,
  REMOVAL_SCHEMA,
  REVIEW_DISCUSSION_SCHEMA,
  reviewDiscussionTask,
  RULE_DISCUSSION_SCHEMA,
  ruleDiscussionTask,
} from "./prompts";

type ItemWithRepo = WorkItem & { repository: Repository };

const exec = promisify(execFile);

// Git operations that would commit, stage or move the branch: Majordome does those on approval
const GIT_DENYLIST = [
  "commit",
  "add",
  "push",
  "stash",
  "reset",
  "checkout",
  "switch",
  "merge",
  "rebase",
  "cherry-pick",
  "revert",
  "restore --staged",
  "rm",
  "mv",
  "tag",
  "worktree",
  "remote",
  "config",
].map((command) => `Bash(git ${command}:*)`);

const running = new Map<string, AbortController>();

export const isRunning = (itemId: string) => running.has(itemId);
export const runningCount = () => running.size;
export const cancel = (itemId: string) => running.get(itemId)?.abort();

const CLAUDE_HOME = path.join(DATA_DIR, "claude-home");
// Corepack's pnpm shims: the image has corepack but no pnpm, and they pick the version the repository pins
const CLAUDE_BIN = path.join(CLAUDE_HOME, "bin");

// A `claude auth login` in CLAUDE_HOME: unlike a setup token, it can reach claude.ai connectors
const loggedIn = () =>
  existsSync(path.join(CLAUDE_HOME, ".claude", ".credentials.json"));

export const claudeConfigured = () =>
  loggedIn() ||
  Boolean(process.env.CLAUDE_CODE_OAUTH_TOKEN || process.env.ANTHROPIC_API_KEY);

// Runs skip permission prompts and read other people's comments, so they only get the connectors named here, or all with *
const CONNECTORS = (process.env.CLAUDE_CONNECTORS ?? "")
  .split(",")
  .map((name) => name.trim());

/**
 * Claude gets a minimal environment: no database URL, no GitHub or Linear
 * token, no SSH agent. HOME is kept under data/ so sessions survive restarts (for revisions).
 */
const claudeEnv = () => {
  const env: Record<string, string> = {
    HOME: CLAUDE_HOME,
    CI: "1",
    PATH: `${CLAUDE_BIN}:${process.env.PATH ?? ""}`,
  };
  for (const key of [
    "LANG",
    "TERM",
    // Either would take precedence over the login and turn the claude.ai connectors off
    ...(loggedIn() ? [] : ["CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_API_KEY"]),
    "COREPACK_ENABLE_DOWNLOAD_PROMPT",
    "IS_SANDBOX",
  ]) {
    if (process.env[key]) env[key] = process.env[key]!;
  }
  return env;
};

const log = (runId: string, type: string, text: string) =>
  db.runEvent
    .create({
      data: {
        runId,
        type,
        text: text.length > 8000 ? `${text.slice(0, 8000)}…` : text,
      },
    })
    .catch(console.error);

const toolSummary = (name: string, input: Record<string, unknown>) => {
  const detail =
    input.command ??
    input.file_path ??
    input.pattern ??
    input.path ??
    input.url ??
    input.description;
  return detail ? `${name}: ${String(detail)}` : name;
};

const record = async (runId: string, message: SDKMessage) => {
  if (message.type === "assistant" && message.parent_tool_use_id === null) {
    for (const block of message.message.content) {
      if (block.type === "text" && block.text.trim())
        await log(runId, "text", block.text);
      if (block.type === "tool_use")
        await log(
          runId,
          "tool",
          toolSummary(block.name, block.input as Record<string, unknown>),
        );
    }
  }
};

const worktreeSpec = (item: ItemWithRepo): WorktreeSpec => {
  if (item.kind === "REVIEW_REQUEST")
    return { kind: "pull", number: Number(item.externalId) };
  if (item.kind === "TRIAGE_ISSUE")
    return {
      kind: "new-branch",
      branch: item.branch!,
      from: item.repository.defaultBranch,
    };
  const snapshot = item.snapshot as { mergeable?: string };
  return {
    kind: "branch",
    branch: item.branch!,
    mergeBase:
      snapshot.mergeable === "CONFLICTING" ? item.baseBranch! : undefined,
  };
};

/**
 * What every run on an item shares. Claude Code files a session under its working directory,
 * so resuming or forking one needs the directory it started in. Once the item is handled its
 * worktree is gone, and only the rules it led to can still be discussed.
 */
const sessionOptions = async (item: ItemWithRepo, checkout: string | null) => {
  const worktree = existsSync(worktreeDir(item.id))
    ? worktreeDir(item.id)
    : null;
  return {
    cwd: checkout ?? worktree ?? contextDir(item.id),
    additionalDirectories: [
      ...(checkout && worktree ? [worktree] : []),
      contextDir(item.id),
    ],
    env: claudeEnv(),
    model: (await getSetting(SETTINGS.claudeModel)) || undefined,
    // bypassPermissions requires a non-root user, or IS_SANDBOX=1
    permissionMode: "bypassPermissions",
    allowDangerouslySkipPermissions: true,
    // The repository's CLAUDE.md and .claude/settings.json, but not this machine's user settings
    settingSources: ["project"],
    hooks: {
      PreToolUse: [
        {
          hooks: [
            async (input) => {
              const server =
                input.hook_event_name === "PreToolUse"
                  ? input.mcp_server
                  : undefined;
              if (
                server?.source !== "claudeai" ||
                CONNECTORS.some(
                  (name) => name === "*" || `claude.ai ${name}` === server.name,
                )
              )
                return {};
              return {
                hookSpecificOutput: {
                  hookEventName: "PreToolUse",
                  permissionDecision: "deny",
                  permissionDecisionReason: `${server.name} is not in Majordome's CLAUDE_CONNECTORS`,
                },
              };
            },
          ],
        },
      ],
    },
    systemPrompt: {
      type: "preset",
      preset: "claude_code",
      append: [BASE_RULES, await guidelinesFor(item.kind, item.repositoryId)]
        .filter(Boolean)
        .join("\n\n"),
    },
    stderr: (data) => console.error(`[claude ${item.id}]`, data.trimEnd()),
  } satisfies Options;
};

/** What a rule Claude proposes stores. Null when it would leave the guideline it rewrites as it is. */
const ruleData = async (item: ItemWithRepo, rule: RuleProposal) => {
  const guideline = rule.guidelineId
    ? await db.guideline.findUnique({ where: { id: rule.guidelineId } })
    : null;
  if (guideline?.body.trim() === rule.body) return null;
  return {
    guidelineId: guideline?.id ?? null,
    title: rule.title,
    body: rule.body,
    // A rewrite keeps the scope the user gave the guideline
    kind: guideline ? guideline.kind : rule.everyKind ? null : item.kind,
    repositoryId: guideline
      ? guideline.repositoryId
      : rule.everyRepository
        ? null
        : item.repositoryId,
  };
};

/** Stores the rules Claude proposes from the feedback a run was started with, for the user to save or dismiss */
const proposeRules = async (
  item: ItemWithRepo,
  run: Run,
  rules: Array<RuleProposal>,
) => {
  if (!run.feedback) return;
  for (const rule of rules) {
    const data = await ruleData(item, rule);
    if (data)
      await db.guidelineProposal.create({ data: { ...data, runId: run.id } });
  }
};

/**
 * A run that only answers the user, with read-only tools: `start` gives its prompt and options,
 * and `apply` stores what it returned besides its answer
 */
const answer = async (
  run: Run,
  start: () => Promise<{ prompt: string; options: Options }>,
  apply: (output: unknown) => Promise<void>,
) => {
  try {
    const { prompt, options } = await start();
    let output: unknown = null;
    let failure: string | null = null;
    for await (const message of query({
      prompt,
      options: {
        ...options,
        disallowedTools: ["Bash", "Edit", "Write", "NotebookEdit"],
      },
    })) {
      if (message.type !== "result") continue;
      await db.run.update({
        where: { id: run.id },
        data: { costUsd: message.total_cost_usd },
      });
      if (message.subtype === "success" && !message.is_error)
        output = unescapeOutput(message.structured_output ?? null);
      else failure = `Claude stopped: ${message.subtype}`;
    }
    if (!output) throw new Error(failure ?? "Claude returned nothing");
    await apply(output);
    const { answer } = output as { answer?: unknown };
    await db.run.update({
      where: { id: run.id },
      data: {
        status: "SUCCEEDED",
        finishedAt: new Date(),
        answer: typeof answer === "string" ? answer : "",
      },
    });
  } catch (error) {
    await db.run.update({
      where: { id: run.id },
      data: {
        status: "FAILED",
        error: error instanceof Error ? error.message : String(error),
        finishedAt: new Date(),
      },
    });
  }
};

/**
 * Turns what the user did to the review (a comment removed, comments of their own) into proposed
 * rules, on a fork of the session behind the proposal: the session and the proposal stay as they
 * are, so the user keeps reviewing meanwhile.
 */
export const learn = (
  item: ItemWithRepo,
  run: Run,
  sessionId: string,
  task: (item: ItemWithRepo, run: Run) => string,
) =>
  answer(
    run,
    async () => ({
      prompt: task(item, run),
      options: {
        ...(await sessionOptions(item, await localCheckout(item.repository))),
        resume: sessionId,
        forkSession: true,
        outputFormat: { type: "json_schema", schema: REMOVAL_SCHEMA },
      },
    }),
    (output) => proposeRules(item, run, ruleProposals(output)),
  );

/** Answers the user's message about a rule Claude proposed, and rewrites the rule when the discussion changes it */
export const reviseRule = (item: ItemWithRepo, run: Run, proposalId: string) =>
  answer(
    run,
    async () => {
      // The run's working directory when the item's worktree is gone
      await mkdir(contextDir(item.id), { recursive: true });
      return {
        prompt: await ruleDiscussionTask(item, run, proposalId),
        options: {
          ...(await sessionOptions(item, await localCheckout(item.repository))),
          outputFormat: {
            type: "json_schema",
            schema: RULE_DISCUSSION_SCHEMA,
          },
        },
      };
    },
    async (output) => {
      const [rule, ...split] = ruleProposals(output);
      if (!rule) return;
      const data = await ruleData(item, rule);
      // The user may have saved or dismissed it while Claude was answering
      if (
        data &&
        (await db.guidelineProposal.findUnique({ where: { id: proposalId } }))
      )
        await db.guidelineProposal.update({ where: { id: proposalId }, data });
      await proposeRules(item, run, split);
    },
  );

/**
 * Runs Claude Code on an item and stores its proposal. A run with feedback
 * resumes the previous session on the same worktree; any other run starts
 * from a clean checkout. A discussion, about a review thread, a conversation comment,
 * the changes to a file or an inline comment of the proposed review, resumes it too, and
 * only changes what Claude returns of the proposal.
 */
export const runClaude = async (
  item: ItemWithRepo,
  run: Run,
  previousSessionId: string | null,
) => {
  const abort = new AbortController();
  running.set(item.id, abort);
  const discussing =
    run.threadId !== null ||
    run.conversationCommentId !== null ||
    run.path !== null ||
    run.commentId !== null;

  try {
    const token = await getSetting(SETTINGS.githubToken);
    if (!token) throw new Error("GitHub is not connected");
    if (!claudeConfigured())
      throw new Error(
        "Log Claude Code in, or set CLAUDE_CODE_OAUTH_TOKEN or ANTHROPIC_API_KEY for the api container",
      );
    const login = (await getSetting(SETTINGS.githubLogin)) ?? "me";

    let prompt: string;
    // Dismissing deletes the worktree but keeps the session: start over, with the feedback as instructions
    const resuming = Boolean(
      run.feedback && previousSessionId && existsSync(worktreeDir(item.id)),
    );
    if (discussing) {
      if (!resuming)
        throw new Error(
          "The session behind this proposal is gone: run Claude again",
        );
      await log(run.id, "info", "Discussing the proposal");
      prompt =
        item.kind === "REVIEW_REQUEST"
          ? reviewDiscussionTask(item, run)
          : discussionTask(item, run);
    } else if (resuming) {
      await log(run.id, "info", "Revising the previous proposal");
      prompt = [
        "The user reviewed your proposal and asks for changes:",
        run.feedback!,
        "",
        "Your previous changes are still in the working tree, except for what the user discarded or edited since: don't bring that back. Update them and return the full proposal again.",
      ].join("\n");
    } else {
      await log(run.id, "info", "Preparing the worktree");
      const worktree = await prepareWorktree(
        item.id,
        item.repository,
        worktreeSpec(item),
      );
      prompt = await buildTask(item, login, token, worktree.conflicts);
      if (run.feedback)
        prompt += `\n\nThe user added these instructions:\n${run.feedback}`;
    }

    const cwd = worktreeDir(item.id);
    // Claude Code files a session under its working directory: starting from the user's clone lets them resume it from there
    const checkout = await localCheckout(item.repository);
    if (checkout) {
      prompt = [
        `Your working copy is ${cwd}: run commands and edit files there, with absolute paths or after \`cd ${cwd}\`.`,
        "The current directory is the user's own clone, read-only and possibly on another branch: don't read code from it either.",
        "",
        prompt,
      ].join("\n");
    }
    const head = (await git(cwd, ["rev-parse", "HEAD"])).trim();
    await mkdir(CLAUDE_BIN, { recursive: true });
    await exec("corepack", [
      "enable",
      "--install-directory",
      CLAUDE_BIN,
      "pnpm",
    ]);

    let sessionId: string | null = null;
    let output: unknown = null;
    let failure: string | null = null;

    for await (const message of query({
      prompt,
      options: {
        ...(await sessionOptions(item, checkout)),
        abortController: abort,
        resume: resuming ? previousSessionId! : undefined,
        disallowedTools: [
          ...GIT_DENYLIST,
          "Bash(gh:*)",
          ...(item.kind === "REVIEW_REQUEST"
            ? ["Edit", "Write", "NotebookEdit"]
            : []),
        ],
        outputFormat: {
          type: "json_schema",
          schema: !discussing
            ? OUTPUT_SCHEMAS[item.kind]
            : item.kind === "REVIEW_REQUEST"
              ? REVIEW_DISCUSSION_SCHEMA
              : DISCUSSION_SCHEMA,
        },
      },
    })) {
      if ("session_id" in message && message.session_id && !sessionId) {
        sessionId = message.session_id;
        await db.run.update({ where: { id: run.id }, data: { sessionId } });
      }
      await record(run.id, message);
      if (message.type === "result") {
        await db.run.update({
          where: { id: run.id },
          data: { costUsd: message.total_cost_usd },
        });
        if (message.subtype === "success" && !message.is_error)
          output = unescapeOutput(message.structured_output ?? null);
        else
          failure = `Claude stopped: ${message.subtype}${"result" in message ? ` ${message.result}` : ""}`;
      }
    }

    if (!output) throw new Error(failure ?? "Claude returned no proposal");

    // Belt and braces: undo any commit and unstage, so the user sees every change in the diff
    const merging =
      (await git(cwd, ["rev-parse", "-q", "--verify", "MERGE_HEAD"], {
        allowFailure: true,
      })) !== null;
    if (!merging) {
      const newHead = (await git(cwd, ["rev-parse", "HEAD"])).trim();
      if (newHead !== head)
        await log(
          run.id,
          "error",
          "Claude committed despite the rules; the commit was undone",
        );
      await git(cwd, ["reset", "-q", "--mixed", head]);
    }

    await proposeRules(item, run, ruleProposals(output));

    if (discussing) {
      const { answer, proposal } =
        item.kind === "REVIEW_REQUEST"
          ? applyReviewDiscussion(toProposal(item.proposal), output)
          : applyDiscussion(
              toProposal(item.proposal),
              output,
              (item.snapshot as unknown as PullSnapshot).threads.map(
                (t) => t.id,
              ),
            );
      await log(run.id, "result", "Answered");
      await db.run.update({
        where: { id: run.id },
        data: { status: "SUCCEEDED", finishedAt: new Date(), answer },
      });
      await db.workItem.update({
        where: { id: item.id },
        data: {
          status: "READY",
          error: null,
          // A discussion is the user working on the proposal: new activity mustn't re-run it from scratch
          proposal: {
            ...proposal,
            edited: true,
            worktreeHash: await worktreeHash(item.id),
          },
        },
      });
      return;
    }

    const revised = proposalFromClaude(output);
    const proposal = {
      ...revised,
      reviewComments: [
        ...revised.reviewComments,
        // A revision is of the review the user is working on: their own comments stay in it
        ...(run.feedback
          ? toProposal(item.proposal).reviewComments.filter((c) => c.mine)
          : []),
      ],
      edited: false,
      worktreeHash: await worktreeHash(item.id),
    };
    // Nothing to approve on the user's PR: go back to watching, keeping Claude's notes.
    // A new comment, thread, CI failure or conflict queues a new run.
    const nothingToDo =
      item.kind === "AUTHORED_PR" &&
      proposal.replies.every((r) => !r.body.trim()) &&
      (await worktreeDiff(item.id)).length === 0;
    // Claude would approve a PR the user already approved: their approval stands, unless a push dismissed it.
    // The snapshot is read again since the user may have reviewed, or a push dismissed the approval, during the run.
    const stillApproved =
      item.kind === "REVIEW_REQUEST" &&
      proposal.reviewEvent === "APPROVE" &&
      lastReview(
        (await db.workItem.findUniqueOrThrow({ where: { id: item.id } }))
          .snapshot as unknown as PullSnapshot,
        login,
      )?.state === "APPROVED";

    await log(
      run.id,
      "result",
      nothingToDo
        ? "Checked: nothing to do"
        : stillApproved
          ? "Still approved: kept watching"
          : "Proposal ready",
    );
    await db.run.update({
      where: { id: run.id },
      data: { status: "SUCCEEDED", finishedAt: new Date() },
    });
    await db.workItem.update({
      where: { id: item.id },
      data: {
        feedback: null,
        ...(nothingToDo || stillApproved
          ? { status: "WATCHING", reasons: [], proposal, error: null }
          : { status: "READY", proposal, error: null }),
      },
    });
  } catch (error) {
    const cancelled = abort.signal.aborted;
    const message = cancelled
      ? "Cancelled"
      : error instanceof Error
        ? error.message
        : String(error);
    await log(run.id, "error", message);
    await db.run.update({
      where: { id: run.id },
      data: {
        status: cancelled ? "CANCELLED" : "FAILED",
        error: message,
        finishedAt: new Date(),
      },
    });
    await db.workItem.update({
      where: { id: item.id },
      data: {
        feedback: null,
        // A discussion that failed or was stopped leaves the proposal ready: the error shows in the discussion
        ...(discussing
          ? { status: "READY" }
          : cancelled
            ? { status: "DISMISSED" }
            : { status: "FAILED", error: message }),
      },
    });
  } finally {
    running.delete(item.id);
  }
};
