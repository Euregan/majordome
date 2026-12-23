import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
} from "react";
import { Link } from "wouter";
import {
  ArrowLeft,
  BellDot,
  Check,
  CheckCheck,
  ChevronRight,
  EyeOff,
  ThumbsUp,
  ExternalLink,
  Play,
  Square,
  Trash2,
} from "lucide-react";
import {
  useApproveMutation,
  useCancelRunMutation,
  useDiscardHunkMutation,
  useDiscussChangeMutation,
  useDiscussMutation,
  useDiscussConversationCommentMutation,
  useDismissMutation,
  useApprovePullMutation,
  useRemoveItemMutation,
  useRunItemMutation,
  useDiscussCommentMutation,
  useExplainRemovalMutation,
  useGuidelinesQuery,
  useUpdateProposalMutation,
  useWorkItemQuery,
  useWorkItemSubscription,
  type ReplyOutcome,
} from "../api";
import { Avatar } from "../components/Avatar";
import { Discussion } from "../components/Discussion";
import { RuleChips, RuleProposal } from "../components/Rules";
import { Markdown } from "../components/Markdown";
import { Status } from "../components/Status";
import { KindBadge } from "../components/Kind";
import { ReplyTag } from "../components/ReplyTag";
import { displayKind, outcome, plural, reviewSize, timeAgo } from "../labels";
import { useShortcuts } from "../shortcuts";
import { theme } from "../theme.css";
import * as ui from "../ui.css";
import * as css from "./Item.css";

// The diff renderer bundles syntax highlighting: load it only when needed
const Diff = lazy(() =>
  import("../components/Diff").then((m) => ({ default: m.Diff })),
);
const Hunk = lazy(() =>
  import("../components/Diff").then((m) => ({ default: m.Hunk })),
);

type ReviewEvent = "COMMENT" | "APPROVE" | "REQUEST_CHANGES";

const SUBMIT_REVIEW_LABELS = {
  COMMENT: "Comment",
  APPROVE: "Approve",
  REQUEST_CHANGES: "Request changes",
} satisfies Record<ReviewEvent, string>;

type Draft = {
  summary: string;
  commitMessage: string;
  replies: Array<{
    threadId: string | null;
    context: string;
    body: string;
    resolve: boolean;
    outcome: ReplyOutcome | null;
    guidelineIds: Array<string>;
  }>;
  reviewEvent: ReviewEvent;
  reviewBody: string;
  reviewComments: Array<{
    id: string;
    path: string;
    line: number;
    body: string;
    removed: boolean;
    mine: boolean;
    deleted: boolean;
    guidelineIds: Array<string>;
  }>;
  prTitle: string;
  prBody: string;
  guidelineIds: Array<string>;
};

const posted = (comments: Draft["reviewComments"]) =>
  comments.filter((comment) => !comment.removed);

const RECENT_RUNS = 3;

/** How much Claude prepared, before reading any of it */
const ChangeSize = ({
  kind,
  diffStat,
  draft,
}: {
  kind: "AUTHORED_PR" | "REVIEW_REQUEST" | "TRIAGE_ISSUE";
  diffStat: { files: number; additions: number; deletions: number } | null;
  draft: Draft;
}) => {
  const resolving = draft.replies.filter((reply) => reply.resolve).length;
  return (
    <div className={css.changeSize}>
      {diffStat && diffStat.files > 0 && (
        <span>
          <span className={css.additions}>+{diffStat.additions}</span>
          <span className={css.deletions}>−{diffStat.deletions}</span>
          <span className={ui.subtle}>
            in {plural(diffStat.files, "file", "files")}
          </span>
        </span>
      )}
      {kind === "AUTHORED_PR" && (
        <span className={ui.subtle}>
          {plural(draft.replies.length, "reply", "replies")}
          {resolving > 0 &&
            `, resolves ${plural(resolving, "thread", "threads")}`}
        </span>
      )}
      {kind === "REVIEW_REQUEST" && (
        <span className={ui.subtle}>
          {reviewSize(draft.reviewEvent, posted(draft.reviewComments).length)}
        </span>
      )}
    </div>
  );
};

const CopyCommand = ({ command }: { command: string }) => {
  const [copied, setCopied] = useState(false);
  return (
    <div className={ui.spread}>
      <code className={ui.mono} style={{ fontSize: 12, userSelect: "all" }}>
        {command}
      </code>
      <button
        onClick={() =>
          navigator.clipboard.writeText(command).then(() => setCopied(true))
        }
      >
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
};

const Runs = ({
  runs,
  checkoutPath,
}: {
  checkoutPath: string | null;
  runs: Array<{
    id: string;
    status: string;
    trigger: string;
    feedback: string | null;
    sessionId: string | null;
    costUsd: number | null;
    startedAt: Date;
    events: Array<{ id: string; at: Date; type: string; text: string }>;
  }>;
}) => {
  // Only a run still going is open at first: a finished run's log is rarely what you came for
  const [open, setOpen] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const shown = open ?? runs.find((run) => run.status === "RUNNING")?.id;
  return (
    <section className={ui.card}>
      <h2>Claude runs</h2>
      {runs.length === 0 && <p className={ui.subtle}>No run yet.</p>}
      <div>
        {(all ? runs : runs.slice(0, RECENT_RUNS)).map((run) => (
          <div key={run.id} className={ui.stack}>
            <button
              className={css.runToggle}
              aria-expanded={shown === run.id}
              onClick={() => setOpen(shown === run.id ? "" : run.id)}
            >
              <ChevronRight
                size={14}
                className={shown === run.id ? css.chevronOpen : css.chevron}
              />
              <span className={ui.grow}>
                {run.trigger}
                {run.feedback && (
                  <span className={ui.subtle}> · “{run.feedback}”</span>
                )}
              </span>
              <span
                className={ui.subtle}
                style={
                  run.status === "FAILED"
                    ? { color: theme.color.foreground.negative }
                    : undefined
                }
              >
                {run.status.toLowerCase()} · {timeAgo(run.startedAt)}
                {run.costUsd != null && ` · ${run.costUsd.toFixed(2)}`}
              </span>
            </button>
            {shown === run.id && (
              <div
                className={ui.stack}
                style={{ maxHeight: 400, overflowY: "auto" }}
              >
                {run.sessionId &&
                  (checkoutPath ? (
                    <CopyCommand
                      command={`cd ${checkoutPath} && claude --resume ${run.sessionId}`}
                    />
                  ) : (
                    <div
                      className={`${ui.mono} ${ui.subtle}`}
                      style={{ fontSize: 12 }}
                    >
                      Session{" "}
                      <span style={{ userSelect: "all" }}>{run.sessionId}</span>
                    </div>
                  ))}
                {run.events.map((event) =>
                  event.type === "text" ? (
                    <Markdown key={event.id}>{event.text}</Markdown>
                  ) : (
                    <div
                      key={event.id}
                      className={
                        event.type === "tool"
                          ? `${ui.mono} ${ui.subtle}`
                          : event.type === "error"
                            ? ui.error
                            : ui.prose
                      }
                      style={{ fontSize: event.type === "tool" ? 12 : 14 }}
                    >
                      {event.type === "tool" ? `→ ${event.text}` : event.text}
                    </div>
                  ),
                )}
              </div>
            )}
          </div>
        ))}
      </div>
      {!all && runs.length > RECENT_RUNS && (
        <div>
          <button onClick={() => setAll(true)}>
            Show {runs.length - RECENT_RUNS} older runs
          </button>
        </div>
      )}
    </section>
  );
};

const PullComments = ({
  comments,
}: {
  comments: Array<{
    author: string;
    body: string;
    url: string;
    createdAt: Date;
  }>;
}) => (
  <div className={css.comments}>
    {comments.map((comment) => (
      <div key={comment.url} className={css.comment}>
        <a
          href={comment.url}
          target="_blank"
          rel="noreferrer"
          className={ui.subtle}
        >
          <span className={ui.row}>
            <Avatar login={comment.author} size={16} /> @{comment.author} ·{" "}
            {timeAgo(comment.createdAt)}
          </span>
        </a>
        <Markdown>{comment.body}</Markdown>
      </div>
    ))}
  </div>
);

const firstLine = (text: string) => text.trim().split("\n")[0];

/** One line per thread, and per reply in the PR conversation, saying what the proposal does about it */
const CommentsOverview = ({
  threads,
  newComments,
  replies,
  conversationReplies,
}: {
  threads: Array<{
    id: string;
    path: string;
    line: number | null;
    comments: Array<{ body: string }>;
  }>;
  newComments: Array<{ body: string }>;
  replies: Draft["replies"];
  conversationReplies: Draft["replies"];
}) => {
  const rows = [
    ...threads.map((thread) => {
      const reply = replies.find((r) => r.threadId === thread.id);
      return {
        anchor: thread.id,
        where: `${thread.path}${thread.line ? `:${thread.line}` : ""}`,
        excerpt: reply?.context ?? firstLine(thread.comments[0]?.body ?? ""),
        reply,
      };
    }),
    ...conversationReplies.map((reply) => ({
      anchor: "conversation",
      where: "Conversation",
      excerpt: reply.context,
      reply,
    })),
    ...(conversationReplies.length === 0 && newComments.length > 0
      ? [
          {
            anchor: "conversation",
            where: "Conversation",
            excerpt: firstLine(newComments[0].body),
            reply: undefined,
          },
        ]
      : []),
  ];
  // A single comment's tag is right there in its thread
  if (rows.length < 2) return null;
  return (
    <div className={css.overview}>
      {rows.map((row, index) => (
        <a key={index} href={`#${row.anchor}`} className={css.overviewRow}>
          <ReplyTag reply={row.reply} />
          <span
            className={`${ui.mono} ${ui.subtle} ${css.ellipsis}`}
            title={row.where}
          >
            {row.where}
          </span>
          <span className={css.ellipsis} style={{ fontSize: 14 }}>
            {row.excerpt}
          </span>
          <span className={`${ui.row} ${ui.subtle}`}>
            {row.reply?.resolve && (
              <>
                <CheckCheck size={14} /> Resolves
              </>
            )}
          </span>
        </a>
      ))}
    </div>
  );
};

/** The PR's own changes. Fetched once (big PRs are heavy), not on every refresh. */
const PullRequestDiff = ({
  id,
  ...diff
}: { id: string } & Pick<
  ComponentProps<typeof Diff>,
  "comments" | "onComment" | "onCommentChange" | "onCommentRemove"
>) => {
  const [loading, error, item] = useWorkItemQuery(
    [{ pullDiff: ["path", "status", "patch"] }],
    { id },
  );
  return (
    <section className={ui.card}>
      <h2>Changes in this PR</h2>
      {error && <p className={ui.error}>{error.message}</p>}
      {loading && !item && <p className={ui.subtle}>Loading diff…</p>}
      {item && (
        <Suspense fallback={<p className={ui.subtle}>Loading diff…</p>}>
          <Diff files={item.pullDiff} {...diff} />
        </Suspense>
      )}
    </section>
  );
};

/** `onDone` moves on, once the item is handled */
export const Item = ({ id, onDone }: { id: string; onDone: () => void }) => {
  const [, error, item] = useWorkItemSubscription(
    [
      "id",
      "kind",
      "status",
      "title",
      "url",
      "number",
      "identifier",
      "branch",
      "baseBranch",
      "canMerge",
      "needsReviewer",
      "ciRunning",
      "reviewDecision",
      "approvedBy",
      "myReview",
      "author",
      "requestedFrom",
      "reasons",
      "outdated",
      "manual",
      "error",
      "worktreePath",
      "checkoutPath",
      { repository: ["id", "owner", "name"] },
      {
        proposal: [
          "summary",
          "commitMessage",
          {
            replies: [
              "threadId",
              "context",
              "body",
              "resolve",
              "outcome",
              "guidelineIds",
            ],
          },
          "reviewEvent",
          "reviewBody",
          {
            reviewComments: [
              "id",
              "path",
              "line",
              "body",
              "removed",
              "mine",
              "deleted",
              "guidelineIds",
            ],
          },
          "prTitle",
          "prBody",
          "guidelineIds",
        ],
      },
      {
        commentDiscussions: [
          "commentId",
          { turns: ["id", "message", "answer", "status", "error"] },
        ],
      },
      {
        guidelineProposals: [
          "id",
          "title",
          "body",
          "kind",
          "runId",
          { repository: ["id", "owner", "name"] },
          { guideline: ["title", "body"] },
          { discussion: ["id", "message", "answer", "status", "error"] },
        ],
      },
      {
        threads: [
          "id",
          "path",
          "line",
          "isResolved",
          "diffHunk",
          { comments: ["author", "body", "url", "createdAt"] },
          { discussion: ["id", "message", "answer", "status", "error"] },
        ],
      },
      {
        newComments: [
          "id",
          "author",
          "body",
          "url",
          "createdAt",
          { discussion: ["id", "message", "answer", "status", "error"] },
        ],
      },
      { diff: ["path", "status", "patch"] },
      { diffStat: ["files", "additions", "deletions"] },
      { pullStat: ["files", "additions", "deletions"] },
      {
        changeDiscussions: [
          "path",
          { turns: ["id", "message", "hunk", "answer", "status", "error"] },
        ],
      },
      {
        runs: [
          "id",
          "status",
          "trigger",
          "feedback",
          "sessionId",
          "costUsd",
          "error",
          "startedAt",
          "finishedAt",
          { events: ["id", "at", "type", "text"] },
        ],
      },
    ],
    { id },
  );

  const [runItem, starting, runError] = useRunItemMutation(["id"]);
  const [cancelRun] = useCancelRunMutation(["id"]);
  const [dismiss, dismissing] = useDismissMutation(["id"]);
  const [approvePull, approvingPull, approvePullError] = useApprovePullMutation(
    ["id"],
  );
  const [removeItem, removing] = useRemoveItemMutation(["id"]);
  const [saveProposal, saving] = useUpdateProposalMutation(["id"]);
  const [approve, approving, approveError] = useApproveMutation(["id"]);
  const [discardHunk] = useDiscardHunkMutation(["id"]);
  const [discuss] = useDiscussMutation(["id"]);
  const [discussConversationComment] = useDiscussConversationCommentMutation([
    "id",
  ]);
  const [discussChange] = useDiscussChangeMutation(["id"]);
  const [discussComment] = useDiscussCommentMutation(["id"]);
  const [explainRemoval] = useExplainRemovalMutation(["id"]);
  const [, , guidelines, refetchGuidelines] = useGuidelinesQuery(
    [
      "id",
      "title",
      "body",
      "kind",
      "enabled",
      { repository: ["id", "owner", "name"] },
    ],
    { fetchPolicy: "cache-and-network" },
  );
  // The hunk picked in the changes for the next message about its file
  const [about, setAbout] = useState<{ path: string; hunk: string } | null>(
    null,
  );
  // The mutation hook stops reporting loading after its first call, and keeps its last error
  const [discarding, setDiscarding] = useState(false);
  const [discardError, setDiscardError] = useState<string | null>(null);

  const [draft, setDraft] = useState<Draft | null>(null);
  const [dirty, setDirty] = useState(false);
  const [feedback, setFeedback] = useState("");
  // The inline comments the user opened or closed themselves; the others are open unless removed
  const [openComments, setOpenComments] = useState<Record<string, boolean>>({});

  const proposal = item?.proposal;
  useEffect(() => {
    if (dirty) return;
    setDraft(
      proposal
        ? {
            summary: proposal.summary,
            commitMessage: proposal.commitMessage ?? "",
            replies: proposal.replies.map((r) => ({ ...r })),
            reviewEvent: proposal.reviewEvent ?? "COMMENT",
            reviewBody: proposal.reviewBody ?? "",
            reviewComments: proposal.reviewComments.map((c) => ({ ...c })),
            prTitle: proposal.prTitle ?? "",
            prBody: proposal.prBody ?? "",
            guidelineIds: proposal.guidelineIds,
          }
        : null,
    );
    // Only reset when the server's proposal changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(proposal)]);

  const save = async () => {
    if (!draft) return;
    await saveProposal({
      id,
      proposal: {
        ...draft,
        commitMessage: draft.commitMessage || undefined,
        replies: draft.replies.map((r) => ({
          ...r,
          threadId: r.threadId ?? undefined,
          outcome: r.outcome ?? undefined,
        })),
        reviewEvent:
          item?.kind === "REVIEW_REQUEST" ? draft.reviewEvent : undefined,
        reviewBody: draft.reviewBody || undefined,
        prTitle: draft.prTitle || undefined,
        prBody: draft.prBody || undefined,
      },
    });
    setDirty(false);
  };

  // Moving to another item keeps your edits, unless what moved on approved or dropped them
  const handled = useRef(false);
  const saveOnLeave = useRef<(() => Promise<void>) | null>(null);
  useEffect(() => {
    saveOnLeave.current = dirty ? save : null;
  });
  useEffect(
    () => () => {
      if (!handled.current) saveOnLeave.current?.().catch(() => undefined);
    },
    [],
  );

  const handle = () => {
    handled.current = true;
    onDone();
  };

  const ready = item?.status === "READY";
  const canDismiss = ready || item?.status === "FAILED";
  const doDismiss = () => {
    dismiss({ id }).catch(() => undefined);
    handle();
  };

  // A single key would be too easy to hit by mistake for something that drops Claude's work
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const timeout = setTimeout(() => setArmed(false), 2000);
    return () => clearTimeout(timeout);
  }, [armed]);

  useShortcuts({
    e: () => {
      if (!canDismiss || dismissing) return;
      if (armed) doDismiss();
      else setArmed(true);
    },
    o: () => item && window.open(item.url, "_blank", "noreferrer"),
  });

  if (error) return <p className={ui.error}>{error.message}</p>;
  if (!item) return <p className={ui.subtle}>Loading…</p>;

  const edit = (change: Partial<Draft>) => {
    setDraft((d) => (d ? { ...d, ...change } : d));
    setDirty(true);
  };
  // Nothing to learn from taking back a comment of your own: it just goes
  const removeOwnComment = (commentId: string) =>
    draft &&
    edit({
      reviewComments: draft.reviewComments.filter((c) => c.id !== commentId),
    });

  // Moves on right away: a failed approval puts the item back in the list, with its error
  const doApprove = async () => {
    handle();
    if (dirty) await save();
    await approve({ id }).catch(() => undefined);
  };

  const discard = async (path: string, hunk: string) => {
    setDiscarding(true);
    setDiscardError(null);
    await discardHunk({ id, path, hunk }).catch((error: Error) =>
      setDiscardError(error.message),
    );
    setDiscarding(false);
  };

  const busy =
    item.status === "RUNNING" ||
    item.status === "QUEUED" ||
    item.status === "APPLYING";
  const canEdit = ready && !approving;
  // The proposal stays on screen while Claude answers, so the discussion and what it changes stay in view
  const commentTurns = (commentId: string) =>
    item.commentDiscussions.find(
      (discussion) => discussion.commentId === commentId,
    )?.turns ?? [];
  const turns = [
    ...item.threads.flatMap((thread) => thread.discussion),
    ...item.newComments.flatMap((comment) => comment.discussion),
    ...item.changeDiscussions.flatMap((discussion) => discussion.turns),
    ...(draft?.reviewComments ?? []).flatMap((comment) =>
      commentTurns(comment.id),
    ),
  ];
  // Telling Claude why a comment was removed leaves the item ready: only a discussion holds it
  const discussing =
    item.status === "RUNNING" &&
    turns.some((turn) => turn.status === "RUNNING");
  const runs = item.runs;

  const ruleProposals = (proposals: typeof item.guidelineProposals) =>
    proposals.map((proposal) => (
      <RuleProposal
        key={proposal.id}
        proposal={proposal}
        onDone={refetchGuidelines}
      />
    ));
  // A rule sits under the answer it came with; the others came from a revision
  const rulesAfter = (turnId: string) =>
    ruleProposals(
      item.guidelineProposals.filter((proposal) => proposal.runId === turnId),
    );
  const ruleChips = (ids: Array<string>) => (
    <RuleChips
      ids={ids}
      guidelines={guidelines ?? []}
      onSaved={refetchGuidelines}
    />
  );
  const otherReplies = (draft?.replies ?? []).flatMap((reply, index) =>
    item.threads.some((thread) => thread.id === reply.threadId) ? [] : [index],
  );

  const fileDiscussion = (path: string) => {
    const turns =
      item.changeDiscussions.find((discussion) => discussion.path === path)
        ?.turns ?? [];
    const hunk = about?.path === path ? about.hunk : null;
    if (turns.length === 0 && !hunk) return null;
    return (
      <div className={css.fileDiscussion}>
        <Discussion
          turns={turns}
          about={hunk}
          onClearAbout={() => setAbout(null)}
          renderHunk={(text) => (
            <Suspense fallback={null}>
              <Hunk path={path} hunk={text} />
            </Suspense>
          )}
          disabled={!canEdit || saving || discarding}
          after={rulesAfter}
          onSend={async (message) => {
            if (dirty) await save();
            await discussChange({ id, path, hunk: hunk ?? undefined, message });
            setAbout(null);
          }}
        />
      </div>
    );
  };

  const replyEditor = (replies: Draft["replies"], index: number) => (
    <>
      <textarea
        className={ui.textarea}
        value={replies[index].body}
        disabled={!canEdit}
        onChange={(e) =>
          edit({
            replies: replies.map((r, i) =>
              i === index ? { ...r, body: e.target.value } : r,
            ),
          })
        }
      />
      {ruleChips(replies[index].guidelineIds)}
      <div className={ui.row}>
        {replies[index].threadId && (
          <label className={ui.row} style={{ fontSize: 14 }}>
            <input
              type="checkbox"
              checked={replies[index].resolve}
              disabled={!canEdit}
              onChange={(e) =>
                edit({
                  replies: replies.map((r, i) =>
                    i === index ? { ...r, resolve: e.target.checked } : r,
                  ),
                })
              }
            />
            Resolve thread
          </label>
        )}
        <button
          disabled={!canEdit}
          onClick={() =>
            edit({ replies: replies.filter((_, i) => i !== index) })
          }
        >
          Don't post
        </button>
      </div>
    </>
  );

  const dismissButton = (
    <button
      className={armed ? css.armed : undefined}
      onClick={doDismiss}
      disabled={dismissing}
    >
      <span className={ui.row}>
        <Trash2 size={14} />
        {armed ? (
          <>
            Press <kbd className={ui.kbd}>e</kbd> again
          </>
        ) : (
          "Dismiss"
        )}
      </span>
    </button>
  );

  return (
    <div className={ui.page}>
      <Link href="/" className={`${ui.subtle} ${css.back}`}>
        <span className={ui.row}>
          <ArrowLeft size={14} /> Inbox
        </span>
      </Link>

      <section className={ui.card}>
        <div className={css.heading}>
          <div className={ui.spread}>
            <KindBadge kind={displayKind(item)} />
            <span className={ui.row}>
              <Status item={item} />
              {item.canMerge && (
                <span
                  className={ui.badge}
                  style={{ color: theme.color.foreground.positive }}
                >
                  Ready to merge
                </span>
              )}
            </span>
          </div>
          <h1 className={css.title}>{item.title}</h1>
          <div className={`${ui.subtle} ${css.factLine}`}>
            <a
              href={item.url}
              target="_blank"
              rel="noreferrer"
              className={css.source}
              title={`${item.repository.owner}/${item.repository.name}`}
            >
              {item.repository.name}
              {item.number ? ` #${item.number}` : ""}
              {item.identifier ? ` ${item.identifier}` : ""}
              <ExternalLink size={12} />
            </a>
            {item.author && (
              <span>
                <Avatar login={item.author} size={16} />
                {item.author}
              </span>
            )}
            {item.requestedFrom.length > 0 && (
              <span title="Asked to review it, in a GitHub team you watch">
                for {item.requestedFrom.map((who) => `@${who}`).join(", ")}
              </span>
            )}
            {item.branch && (
              <span>
                <span
                  className={`${ui.mono} ${css.branch}`}
                  title={item.branch}
                >
                  {item.branch}
                </span>
                {item.baseBranch && (
                  <>
                    →
                    <span
                      className={`${ui.mono} ${css.branch}`}
                      title={item.baseBranch}
                    >
                      {item.baseBranch}
                    </span>
                  </>
                )}
              </span>
            )}
            {item.pullStat && (
              <span title={plural(item.pullStat.files, "file", "files")}>
                <span className={css.additions}>
                  +{item.pullStat.additions}
                </span>
                <span className={css.deletions}>
                  −{item.pullStat.deletions}
                </span>
              </span>
            )}
            {item.approvedBy.length > 0 && (
              <span
                className={css.approved}
                title={`Approved by ${item.approvedBy.join(", ")}`}
              >
                <Check size={14} />
                {item.approvedBy.join(", ")}
              </span>
            )}
            {item.manual && <span>added by hand</span>}
          </div>
        </div>
        <div className={css.facts}>
          {ready && draft && (
            <ChangeSize
              kind={item.kind}
              diffStat={item.diffStat}
              draft={draft}
            />
          )}
          {item.reasons.length > 0 && (
            <div className={ui.subtle}>{item.reasons.join(" · ")}</div>
          )}
        </div>
        {item.outdated && (
          <div className={ui.notice}>
            <div className={ui.spread}>
              <span className={ui.row}>
                <BellDot size={16} />
                <span>
                  <strong>
                    New activity on{" "}
                    {item.kind === "TRIAGE_ISSUE" ? "Linear" : "GitHub"}
                  </strong>{" "}
                  since you started on this proposal, so Claude didn't re-run.
                  Running again discards your edits.
                </span>
              </span>
              <button
                onClick={() => runItem({ id }).catch(() => undefined)}
                disabled={starting}
              >
                <span className={ui.row}>
                  <Play size={14} /> Run again
                </span>
              </button>
            </div>
          </div>
        )}
        {item.error && <p className={ui.error}>{item.error}</p>}
        {runError && <p className={ui.error}>{runError.message}</p>}
        {approveError && <p className={ui.error}>{approveError.message}</p>}
        {approvePullError && (
          <p className={ui.error}>{approvePullError.message}</p>
        )}
        {ruleProposals(
          item.guidelineProposals.filter(
            (proposal) => !turns.some((turn) => turn.id === proposal.runId),
          ),
        )}

        <div className={ui.row}>
          {busy ? (
            item.status !== "APPLYING" && (
              <button onClick={() => cancelRun({ id }).catch(() => undefined)}>
                <span className={ui.row}>
                  <Square size={14} /> Stop
                </span>
              </button>
            )
          ) : (
            <button
              onClick={() => runItem({ id }).catch(() => undefined)}
              disabled={starting}
            >
              <span className={ui.row}>
                <Play size={14} />{" "}
                {runs.length ? "Run again from scratch" : "Run Claude"}
              </span>
            </button>
          )}
          {item.kind === "REVIEW_REQUEST" &&
            !busy &&
            item.status !== "DONE" &&
            item.status !== "CLOSED" && (
              <button
                onClick={() =>
                  approvePull({ id })
                    .then(handle)
                    .catch(() => undefined)
                }
                disabled={approvingPull}
              >
                <span className={ui.row}>
                  <ThumbsUp size={14} /> Approve on GitHub, no comment
                </span>
              </button>
            )}
          {item.status === "FAILED" && dismissButton}
          {item.manual && item.status !== "CLOSED" && !busy && (
            <button
              onClick={() => removeItem({ id }).catch(() => undefined)}
              disabled={removing}
            >
              <span className={ui.row}>
                <EyeOff size={14} /> Stop tracking
              </span>
            </button>
          )}
        </div>
        {item.worktreePath && item.diff.length > 0 && (
          <p className={ui.subtle}>
            Worktree: <span className={ui.mono}>{item.worktreePath}</span>{" "}
            (under the project's <code>data/</code> folder; open it in your
            editor to tweak the changes before approving)
          </p>
        )}
      </section>

      {draft && !ready && !discussing && (
        <section className={ui.card}>
          <h2>
            {item.status === "WATCHING"
              ? "Claude checked: nothing to do"
              : "Claude's last summary"}
          </h2>
          <Markdown>{draft.summary}</Markdown>
        </section>
      )}

      {draft && (ready || discussing) && (
        <section className={ui.card}>
          <h2>Claude's summary</h2>
          <Markdown>{draft.summary}</Markdown>
          {ruleChips(draft.guidelineIds)}

          {item.kind !== "REVIEW_REQUEST" && (
            <label className={ui.field}>
              Commit message
              <textarea
                className={ui.textarea}
                style={{ minHeight: 50 }}
                value={draft.commitMessage}
                disabled={!canEdit}
                onChange={(e) => edit({ commitMessage: e.target.value })}
              />
            </label>
          )}

          {item.kind === "TRIAGE_ISSUE" && (
            <>
              <label className={ui.field}>
                Pull request title
                <input
                  value={draft.prTitle}
                  disabled={!canEdit}
                  onChange={(e) => edit({ prTitle: e.target.value })}
                />
              </label>
              <label className={ui.field}>
                Pull request description
                <textarea
                  className={ui.textarea}
                  style={{ minHeight: 140 }}
                  value={draft.prBody}
                  disabled={!canEdit}
                  onChange={(e) => edit({ prBody: e.target.value })}
                />
              </label>
            </>
          )}

          {item.kind === "AUTHORED_PR" && (
            <div className={css.section}>
              <h3 style={{ fontSize: 15 }}>Comments and replies</h3>
              <div className={css.entries}>
                {item.threads.length === 0 &&
                  item.newComments.length === 0 &&
                  otherReplies.length === 0 && (
                    <p className={ui.subtle}>No replies.</p>
                  )}
                <CommentsOverview
                  threads={item.threads}
                  newComments={item.newComments}
                  replies={draft.replies}
                  conversationReplies={otherReplies.map(
                    (index) => draft.replies[index],
                  )}
                />
                {item.threads.map((thread) => {
                  const index = draft.replies.findIndex(
                    (r) => r.threadId === thread.id,
                  );
                  const header = (
                    <>
                      <ReplyTag
                        reply={index === -1 ? undefined : draft.replies[index]}
                      />{" "}
                      <span className={ui.mono}>
                        {thread.path}
                        {thread.line ? `:${thread.line}` : ""}
                        {thread.isResolved ? " (resolved)" : ""}
                      </span>
                    </>
                  );
                  const headerClass = `${css.threadHeader} ${ui.subtle}`;
                  return (
                    <div
                      key={thread.id}
                      id={thread.id}
                      className={css.threadSlot}
                    >
                      <div className={css.thread}>
                        {thread.diffHunk ? (
                          <details>
                            <summary className={headerClass}>{header}</summary>
                            <div className={css.code}>
                              <Suspense
                                fallback={
                                  <p className={ui.subtle}>Loading code…</p>
                                }
                              >
                                <Hunk
                                  path={thread.path}
                                  hunk={thread.diffHunk}
                                />
                              </Suspense>
                            </div>
                          </details>
                        ) : (
                          <div className={headerClass}>{header}</div>
                        )}
                        <PullComments comments={thread.comments} />
                        <div className={css.reply}>
                          {index === -1 ? (
                            <span className={ui.subtle}>No reply</span>
                          ) : (
                            <>
                              <span className={ui.subtle}>Your reply</span>
                              {replyEditor(draft.replies, index)}
                            </>
                          )}
                        </div>
                        <Discussion
                          turns={thread.discussion}
                          disabled={!canEdit || saving || discarding}
                          after={rulesAfter}
                          onSend={async (message) => {
                            // Claude reads the reply as saved, and its changes replace the draft
                            if (dirty) await save();
                            await discuss({ id, threadId: thread.id, message });
                          }}
                        />
                      </div>
                    </div>
                  );
                })}
                {(item.newComments.length > 0 || otherReplies.length > 0) && (
                  <div id="conversation" className={css.thread}>
                    <div className={`${css.threadHeader} ${ui.subtle}`}>
                      PR conversation
                    </div>
                    {item.newComments.map((comment) => (
                      <div key={comment.id} className={css.conversationComment}>
                        <PullComments comments={[comment]} />
                        <Discussion
                          turns={comment.discussion}
                          disabled={!canEdit || saving || discarding}
                          after={rulesAfter}
                          onSend={async (message) => {
                            // Claude reads the replies as saved, and its changes replace the draft
                            if (dirty) await save();
                            await discussConversationComment({
                              id,
                              commentId: comment.id,
                              message,
                            });
                          }}
                        />
                      </div>
                    ))}
                    {otherReplies.map((index) => (
                      <div key={index} className={css.reply}>
                        <span className={ui.row}>
                          <ReplyTag reply={draft.replies[index]} />
                          <span className={ui.subtle}>
                            Your reply to “{draft.replies[index].context}”
                          </span>
                        </span>
                        {replyEditor(draft.replies, index)}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {item.kind === "REVIEW_REQUEST" && (
            <>
              <label className={ui.field}>
                Verdict
                <select
                  value={draft.reviewEvent}
                  disabled={!canEdit}
                  onChange={(e) =>
                    edit({ reviewEvent: e.target.value as ReviewEvent })
                  }
                >
                  <option value="COMMENT">Comment</option>
                  <option value="APPROVE">Approve</option>
                  <option value="REQUEST_CHANGES">Request changes</option>
                </select>
              </label>
              <label className={ui.field}>
                Review comment
                <textarea
                  className={ui.textarea}
                  value={draft.reviewBody}
                  disabled={!canEdit}
                  onChange={(e) => edit({ reviewBody: e.target.value })}
                />
              </label>
              <div className={css.section}>
                <h3 style={{ fontSize: 15 }}>
                  Inline comments ({posted(draft.reviewComments).length})
                </h3>
                <div className={css.entries}>
                  {draft.reviewComments.map((comment) => {
                    const change = (to: Partial<typeof comment>) =>
                      edit({
                        reviewComments: draft.reviewComments.map((c) =>
                          c.id === comment.id ? { ...c, ...to } : c,
                        ),
                      });
                    const open = openComments[comment.id] ?? !comment.removed;
                    const setOpen = (to: boolean) =>
                      setOpenComments({ ...openComments, [comment.id]: to });
                    return (
                      <div
                        key={comment.id}
                        className={`${ui.stack} ${ui.quote}`}
                      >
                        <div className={ui.spread}>
                          <button
                            className={css.commentToggle}
                            aria-expanded={open}
                            onClick={() => setOpen(!open)}
                          >
                            <ChevronRight
                              size={14}
                              className={open ? css.chevronOpen : css.chevron}
                            />
                            <span className={`${ui.mono} ${ui.subtle}`}>
                              {comment.path}:{comment.line}
                            </span>
                            {comment.removed && (
                              <span className={ui.badge}>Removed</span>
                            )}
                            {comment.mine && (
                              <span className={ui.badge}>Yours</span>
                            )}
                            {!open && (
                              <span className={`${ui.subtle} ${css.ellipsis}`}>
                                {comment.body.trim().split("\n")[0]}
                              </span>
                            )}
                          </button>
                          <button
                            disabled={!canEdit}
                            onClick={() => {
                              if (comment.mine)
                                return removeOwnComment(comment.id);
                              change({ removed: !comment.removed });
                              // Stays open as it is removed, for the reason to be asked right there
                              setOpen(true);
                            }}
                          >
                            {comment.removed ? "Restore" : "Remove"}
                          </button>
                        </div>
                        {open && (
                          <>
                            {comment.removed ? (
                              <p className={`${ui.prose} ${ui.subtle}`}>
                                {comment.body}
                              </p>
                            ) : (
                              <textarea
                                className={ui.textarea}
                                value={comment.body}
                                disabled={!canEdit}
                                onChange={(e) =>
                                  change({ body: e.target.value })
                                }
                              />
                            )}
                            {ruleChips(comment.guidelineIds)}
                            {!comment.mine && (
                              <Discussion
                                // Removing a comment asks why right away, where a kept one waits to be asked about
                                key={String(comment.removed)}
                                turns={commentTurns(comment.id)}
                                startOpen={comment.removed}
                                placeholder={
                                  comment.removed
                                    ? "Why? If it's how you want reviews done, Claude proposes a rule"
                                    : "Ask Claude why, or tell it what to change in the review"
                                }
                                disabled={!canEdit || saving}
                                after={rulesAfter}
                                onSend={async (message) => {
                                  // Claude reads the review as saved
                                  if (dirty) await save();
                                  await (comment.removed
                                    ? explainRemoval({
                                        id,
                                        commentId: comment.id,
                                        why: message,
                                      })
                                    : discussComment({
                                        id,
                                        commentId: comment.id,
                                        message,
                                      }));
                                }}
                              />
                            )}
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          )}

          {ready && (
            <div className={css.section}>
              <h3 style={{ fontSize: 15 }}>Ask Claude to revise</h3>
              <p className={ui.subtle}>
                When what you ask is how you want this done every time, Claude
                proposes a rule with its revision.
              </p>
              <textarea
                className={ui.textarea}
                placeholder="e.g. Don't change the API, fix it in the client instead"
                value={feedback}
                onChange={(e) => setFeedback(e.target.value)}
              />
              <div className={ui.row}>
                <button
                  disabled={!feedback.trim() || starting}
                  onClick={() =>
                    // Claude keeps the comments you wrote yourself through a revision: as saved
                    (dirty ? save() : Promise.resolve())
                      .then(() => runItem({ id, feedback }))
                      .then(() => {
                        setFeedback("");
                        setDirty(false);
                      })
                      .catch(() => undefined)
                  }
                >
                  Revise
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {item.kind !== "REVIEW_REQUEST" &&
        (item.diff.length > 0 || item.changeDiscussions.length > 0) && (
          <section className={ui.card}>
            <h2>Changes</h2>
            {discardError && <p className={ui.error}>{discardError}</p>}
            <Suspense fallback={<p className={ui.subtle}>Loading diff…</p>}>
              <Diff
                files={item.diff}
                onDiscard={
                  ready && item.kind === "AUTHORED_PR" ? discard : undefined
                }
                discardDisabled={discarding || approving}
                onDiscuss={
                  ready && item.kind === "AUTHORED_PR"
                    ? (path, hunk) => setAbout({ path, hunk })
                    : undefined
                }
                footer={
                  item.kind === "AUTHORED_PR" ? fileDiscussion : undefined
                }
              />
            </Suspense>
            {/* Claude may have reverted all its changes to a file while discussing it */}
            {item.changeDiscussions
              .filter(
                (discussion) =>
                  !item.diff.some((file) => file.path === discussion.path),
              )
              .map((discussion) => (
                <div
                  key={discussion.path}
                  className={ui.stack}
                  style={{ gap: 4 }}
                >
                  <span className={ui.mono}>
                    {discussion.path}{" "}
                    <span className={ui.subtle}>(no longer changed)</span>
                  </span>
                  {fileDiscussion(discussion.path)}
                </div>
              ))}
          </section>
        )}

      {item.kind === "REVIEW_REQUEST" && (
        // Remounted after each run, which may have reviewed a newer head
        <PullRequestDiff
          key={runs.find((run) => run.sessionId)?.id ?? "none"}
          id={id}
          comments={posted(draft?.reviewComments ?? [])}
          {...(canEdit &&
            draft && {
              onComment: (path, line, deleted) =>
                edit({
                  reviewComments: [
                    ...draft.reviewComments,
                    {
                      id: crypto.randomUUID(),
                      path,
                      line,
                      body: "",
                      removed: false,
                      mine: true,
                      deleted,
                      guidelineIds: [],
                    },
                  ],
                }),
              onCommentChange: (commentId, body) =>
                edit({
                  reviewComments: draft.reviewComments.map((c) =>
                    c.id === commentId ? { ...c, body } : c,
                  ),
                }),
              onCommentRemove: removeOwnComment,
            })}
        />
      )}

      <Runs runs={runs} checkoutPath={item.checkoutPath} />

      {ready && (
        <div className={css.decision}>
          <div className={css.decisionText}>
            {outcome(item)}
            {approveError && (
              <span className={ui.error}>{approveError.message}</span>
            )}
          </div>
          <div className={css.decisionActions}>
            {dirty && (
              <button onClick={save} disabled={saving}>
                {saving ? "Saving…" : "Save edits"}
              </button>
            )}
            {dismissButton}
            <button
              className={ui.primary}
              onClick={doApprove}
              disabled={approving || saving || discarding}
            >
              <span className={ui.row}>
                <Check size={14} />
                {approving
                  ? "Applying…"
                  : item.kind === "REVIEW_REQUEST"
                    ? SUBMIT_REVIEW_LABELS[draft?.reviewEvent ?? "COMMENT"]
                    : item.kind === "TRIAGE_ISSUE"
                      ? "Commit & open PR"
                      : "Commit, push & reply"}
              </span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
