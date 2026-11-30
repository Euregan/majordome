import { useState } from "react";
import { Link } from "wouter";
import { GitMerge, RefreshCw } from "lucide-react";
import { useConnectionsQuery, useRefreshMutation, useWorkItemsQuery } from "../api";
import { Status } from "../components/Status";
import { KindBadge } from "../components/Kind";
import { displayStatus, timeAgo, type DisplayStatus } from "../labels";
import { usePoll } from "../poll";
import * as ui from "../ui.css";

type Section = { title: string; statuses: ReadonlyArray<DisplayStatus>; mergeable?: boolean };

// A mergeable PR shows under "Ready to merge" unless Claude has something for you on it
const SECTIONS: Array<Section> = [
  { title: "Needs your review", statuses: ["READY", "FAILED"] },
  { title: "Ready to merge", statuses: ["WATCHING", "DISMISSED", "DONE"], mergeable: true },
  { title: "In progress", statuses: ["QUEUED", "RUNNING", "APPLYING"] },
  { title: "Waiting for approval", statuses: ["WAITING_APPROVAL"] },
  { title: "Watching", statuses: ["WATCHING", "DISMISSED", "DONE"], mergeable: false },
  { title: "Closed", statuses: ["CLOSED"] },
];

// REVIEW_REQUIRED is shown as the "Waiting for approval" status instead
const REVIEW_STATES: Record<string, string> = {
  APPROVED: "approved",
  CHANGES_REQUESTED: "changes requested",
};

const Setup = () => {
  const [, , connections] = useConnectionsQuery([{ github: ["login"] }, { linear: ["name"] }, "claude"]);
  if (!connections || (connections.github && connections.claude)) return null;
  return (
    <div className={ui.notice}>
      {!connections.github && (
        <p>
          Connect GitHub and pick repositories in <Link href="/settings">Settings</Link> to start.
        </p>
      )}
      {!connections.claude && (
        <p>
          Claude Code has no credentials: put <code>CLAUDE_CODE_OAUTH_TOKEN</code> (from <code>claude setup-token</code>) or{" "}
          <code>ANTHROPIC_API_KEY</code> in <code>.env</code> and restart the api container.
        </p>
      )}
    </div>
  );
};

export const Inbox = () => {
  const [showClosed, setShowClosed] = useState(false);
  const [, error, items, refetch] = useWorkItemsQuery(
    [
      "id",
      "kind",
      "status",
      "title",
      "url",
      "number",
      "identifier",
      "reasons",
      "error",
      "updatedAt",
      "canMerge",
      "reviewDecision",
      { repository: ["owner", "name"] },
      { proposal: ["summary"] },
    ],
    { all: showClosed },
    { fetchPolicy: "cache-and-network" }
  );
  const [refresh, refreshing] = useRefreshMutation([async () => refetch()]);
  usePoll(refetch);

  return (
    <div className={ui.page}>
      <div className={ui.header}>
        <h1>Inbox</h1>
        <div className={ui.row}>
          <label className={ui.row} style={{ fontSize: 14 }}>
            <input type="checkbox" checked={showClosed} onChange={(e) => setShowClosed(e.target.checked)} /> Show closed
          </label>
          <button onClick={() => refresh(undefined).catch(() => undefined)} disabled={refreshing}>
            <span className={ui.row}>
              <RefreshCw size={14} /> {refreshing ? "Checking…" : "Check now"}
            </span>
          </button>
        </div>
      </div>

      <Setup />
      {error && <p className={ui.error}>{error.message}</p>}
      {items?.length === 0 && <p className={ui.subtle}>Nothing yet. Majordome checks GitHub and Linear every minute.</p>}

      {SECTIONS.map((section) => {
        const sectionItems = (items ?? []).filter(
          (item) =>
            section.statuses.includes(displayStatus(item)) && (section.mergeable === undefined || item.canMerge === section.mergeable)
        );
        if (sectionItems.length === 0) return null;
        return (
          <section key={section.title} className={ui.card}>
            <h2>{section.title}</h2>
            {sectionItems.map((item) => (
              <Link key={item.id} href={`/items/${item.id}`} style={{ color: "inherit", textDecoration: "none" }}>
                <div className={ui.spread}>
                  <div className={ui.grow}>
                    <div className={ui.row}>
                      <KindBadge kind={item.kind} />
                      <strong>{item.title}</strong>
                    </div>
                    <div className={ui.subtle}>
                      {item.repository.owner}/{item.repository.name}
                      {item.kind === "TRIAGE_ISSUE" ? ` · ${item.identifier}, no PR yet` : ` #${item.number}`}
                      {item.kind === "AUTHORED_PR" && item.reviewDecision && REVIEW_STATES[item.reviewDecision] && ` · ${REVIEW_STATES[item.reviewDecision]}`}
                      {item.reasons.length > 0 && ` · ${item.reasons.join(" · ")}`}
                      {item.status === "WATCHING" && item.proposal && " · Claude checked: nothing to do"}
                      {item.canMerge && !section.mergeable && " · mergeable now"}
                    </div>
                    {item.error && <div className={ui.error} style={{ fontSize: 13 }}>{item.error}</div>}
                  </div>
                  <div className={ui.stack} style={{ alignItems: "flex-end" }}>
                    {item.canMerge && section.mergeable ? (
                      <a
                        className={ui.badge}
                        style={{ color: "inherit" }}
                        href={item.url}
                        target="_blank"
                        rel="noreferrer"
                        onClick={(event) => event.stopPropagation()}
                      >
                        <GitMerge size={12} /> Merge on GitHub
                      </a>
                    ) : (
                      <Status status={displayStatus(item)} />
                    )}
                    <span className={ui.subtle}>{timeAgo(item.updatedAt)}</span>
                  </div>
                </div>
              </Link>
            ))}
          </section>
        );
      })}
    </div>
  );
};
