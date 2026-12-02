import { useState, type FormEvent } from "react";
import { Link, useLocation } from "wouter";
import { BellDot, GitMerge, Plus, RefreshCw } from "lucide-react";
import {
  useAddItemMutation,
  useConnectionsQuery,
  useRefreshMutation,
  useWorkItemsQuery,
} from "../api";
import { Status } from "../components/Status";
import { Avatar } from "../components/Avatar";
import { KindBadge } from "../components/Kind";
import {
  DISPLAY_KIND_LABELS,
  displayKind,
  displayStatus,
  timeAgo,
  type DisplayKind,
  type DisplayStatus,
} from "../labels";
import { usePoll } from "../poll";
import * as ui from "../ui.css";

type Section = {
  title: string;
  statuses: ReadonlyArray<DisplayStatus>;
  mergeable?: boolean;
  filterable?: boolean;
};

const AddItem = () => {
  const [, navigate] = useLocation();
  const [add, adding, addError] = useAddItemMutation(["id"], []);
  const [input, setInput] = useState("");
  const [repository, setRepository] = useState("");

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const item = await add({
      input,
      repository: repository.trim() || undefined,
    }).catch(() => null);
    if (item) navigate(`/items/${item.id}`);
  };

  return (
    <form className={ui.stack} onSubmit={submit}>
      <div className={ui.row}>
        <input
          className={ui.grow}
          placeholder="Any PR to fix or review, or a Linear issue to work on (URL, owner/name#123, ENG-123)"
          value={input}
          onChange={(e) => setInput(e.target.value)}
        />
        <input
          placeholder="Repository for an issue (owner/name)"
          value={repository}
          onChange={(e) => setRepository(e.target.value)}
        />
        <button type="submit" disabled={adding || !input.trim()}>
          <span className={ui.row}>
            <Plus size={14} /> {adding ? "Adding…" : "Add"}
          </span>
        </button>
      </div>
      {addError && <p className={ui.error}>{addError.message}</p>}
    </form>
  );
};

// A mergeable PR shows under "Ready to merge" unless Claude has something for you on it
const SECTIONS: Array<Section> = [
  {
    title: "Ready to merge",
    statuses: ["WATCHING", "DISMISSED", "DONE"],
    mergeable: true,
  },
  {
    title: "Needs your review",
    statuses: ["READY", "FAILED"],
    filterable: true,
  },
  { title: "In progress", statuses: ["QUEUED", "RUNNING", "APPLYING"] },
  { title: "Waiting for approval", statuses: ["WAITING_APPROVAL"] },
  {
    title: "Watching",
    statuses: ["WATCHING", "DISMISSED", "DONE"],
    mergeable: false,
  },
  { title: "Closed", statuses: ["CLOSED"] },
];

// REVIEW_REQUIRED is shown as the "Waiting for approval" status instead
const REVIEW_STATES: Record<string, string> = {
  APPROVED: "approved",
  CHANGES_REQUESTED: "changes requested",
};

const Setup = () => {
  const [, , connections] = useConnectionsQuery([
    { github: ["login"] },
    { linear: ["name"] },
    "claude",
  ]);
  if (!connections || (connections.github && connections.claude)) return null;
  return (
    <div className={ui.notice}>
      {!connections.github && (
        <p>
          Connect GitHub and pick repositories in{" "}
          <Link href="/settings">Settings</Link> to start.
        </p>
      )}
      {!connections.claude && (
        <p>
          Claude Code has no credentials: put{" "}
          <code>CLAUDE_CODE_OAUTH_TOKEN</code> (from{" "}
          <code>claude setup-token</code>) or <code>ANTHROPIC_API_KEY</code> in{" "}
          <code>.env</code> and restart the api container.
        </p>
      )}
    </div>
  );
};

type Filters = { kind: DisplayKind | ""; repository: string; author: string };

const FILTERS_KEY = "majordome.inboxFilters";
const NO_FILTERS: Filters = { kind: "", repository: "", author: "" };

const storedFilters = (): Filters => {
  try {
    return {
      ...NO_FILTERS,
      ...JSON.parse(localStorage.getItem(FILTERS_KEY) ?? "{}"),
    };
  } catch {
    return NO_FILTERS;
  }
};

type FilterableItem = Parameters<typeof displayKind>[0] & {
  author: string | null;
  repository: { owner: string; name: string };
};

const repoName = (item: FilterableItem) =>
  `${item.repository.owner}/${item.repository.name}`;

const matches = (item: FilterableItem, filters: Filters) =>
  (!filters.kind || displayKind(item) === filters.kind) &&
  (!filters.repository || repoName(item) === filters.repository) &&
  (!filters.author || item.author === filters.author);

const FilterBar = ({
  items,
  filters,
  onChange,
}: {
  items: Array<FilterableItem>;
  filters: Filters;
  onChange: (filters: Filters) => void;
}) => {
  const repositories = [...new Set(items.map(repoName))].sort();
  const authors = [
    ...new Set(items.map((i) => i.author).filter((a): a is string => !!a)),
  ].sort();
  const count = (kind: DisplayKind | "") =>
    items.filter((i) => matches(i, { ...filters, kind })).length;
  const active = filters.kind || filters.repository || filters.author;

  return (
    <div className={ui.row}>
      {(
        ["", ...Object.keys(DISPLAY_KIND_LABELS)] as Array<DisplayKind | "">
      ).map((kind) => (
        <button
          key={kind || "all"}
          className={filters.kind === kind ? ui.primary : undefined}
          onClick={() => onChange({ ...filters, kind })}
        >
          {kind ? DISPLAY_KIND_LABELS[kind] : "All"} ({count(kind)})
        </button>
      ))}
      {repositories.length > 1 && (
        <select
          value={filters.repository}
          onChange={(e) => onChange({ ...filters, repository: e.target.value })}
        >
          <option value="">All repositories</option>
          {repositories.map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
        </select>
      )}
      {authors.length > 1 && (
        <select
          value={filters.author}
          onChange={(e) => onChange({ ...filters, author: e.target.value })}
        >
          <option value="">All authors</option>
          {authors.map((a) => (
            <option key={a} value={a}>
              @{a}
            </option>
          ))}
        </select>
      )}
      {active && <button onClick={() => onChange(NO_FILTERS)}>Clear</button>}
    </div>
  );
};

export const Inbox = () => {
  const [filters, setFilters] = useState(storedFilters);
  const changeFilters = (next: Filters) => {
    setFilters(next);
    try {
      localStorage.setItem(FILTERS_KEY, JSON.stringify(next));
    } catch {
      // Not persisted in private mode
    }
  };
  const [showClosed, setShowClosed] = useState(false);
  const [, error, items, refetch] = useWorkItemsQuery(
    [
      "id",
      "kind",
      "manual",
      "status",
      "title",
      "url",
      "number",
      "identifier",
      "reasons",
      "outdated",
      "error",
      "activityAt",
      "canMerge",
      "reviewDecision",
      "myReview",
      "author",
      { repository: ["owner", "name"] },
      { proposal: ["summary"] },
    ],
    { all: showClosed },
    { fetchPolicy: "cache-and-network" },
  );
  const [refresh, refreshing] = useRefreshMutation([async () => refetch()]);
  usePoll(refetch);

  return (
    <div className={ui.page}>
      <div className={ui.header}>
        <h1>Inbox</h1>
        <div className={ui.row}>
          <label className={ui.row} style={{ fontSize: 14 }}>
            <input
              type="checkbox"
              checked={showClosed}
              onChange={(e) => setShowClosed(e.target.checked)}
            />{" "}
            Show closed
          </label>
          <button
            onClick={() => refresh(undefined).catch(() => undefined)}
            disabled={refreshing}
          >
            <span className={ui.row}>
              <RefreshCw size={14} /> {refreshing ? "Checking…" : "Check now"}
            </span>
          </button>
        </div>
      </div>

      <AddItem />
      <Setup />
      {error && <p className={ui.error}>{error.message}</p>}
      {items?.length === 0 && (
        <p className={ui.subtle}>
          Nothing yet. Majordome checks GitHub and Linear every minute.
        </p>
      )}

      {SECTIONS.map((section) => {
        const sectionItems = (items ?? []).filter(
          (item) =>
            section.statuses.includes(displayStatus(item)) &&
            (section.mergeable === undefined ||
              item.canMerge === section.mergeable),
        );
        if (sectionItems.length === 0) return null;
        const shown = section.filterable
          ? sectionItems.filter((item) => matches(item, filters))
          : sectionItems;
        return (
          <section key={section.title} className={ui.card}>
            <h2>{section.title}</h2>
            {section.filterable && (
              <FilterBar
                items={sectionItems}
                filters={filters}
                onChange={changeFilters}
              />
            )}
            {shown.length === 0 && (
              <p className={ui.subtle}>Nothing matches these filters.</p>
            )}
            {shown.map((item) => (
              <Link
                key={item.id}
                href={`/items/${item.id}`}
                style={{ color: "inherit", textDecoration: "none" }}
              >
                <div className={ui.spread}>
                  <div className={ui.grow}>
                    <div className={ui.row}>
                      <KindBadge kind={displayKind(item)} />
                      {item.author && <Avatar login={item.author} />}
                      <strong>{item.title}</strong>
                      {item.outdated && (
                        <span className={ui.warningBadge}>
                          <BellDot size={12} /> New activity
                        </span>
                      )}
                    </div>
                    <div className={ui.subtle}>
                      {item.repository.owner}/{item.repository.name}
                      {item.kind === "TRIAGE_ISSUE"
                        ? ` · ${item.identifier}, no PR yet`
                        : ` #${item.number}`}
                      {item.kind === "AUTHORED_PR" &&
                        item.reviewDecision &&
                        REVIEW_STATES[item.reviewDecision] &&
                        ` · ${REVIEW_STATES[item.reviewDecision]}`}
                      {item.reasons.length > 0 &&
                        ` · ${item.reasons.join(" · ")}`}
                      {item.status === "WATCHING" &&
                        item.proposal &&
                        " · Claude checked: nothing to do"}
                      {item.canMerge &&
                        !section.mergeable &&
                        " · mergeable now"}
                    </div>
                    {item.error && (
                      <div className={ui.error} style={{ fontSize: 13 }}>
                        {item.error}
                      </div>
                    )}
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
                        <GitMerge size={12} /> Merge
                      </a>
                    ) : (
                      <Status item={item} />
                    )}
                    <span className={ui.subtle}>
                      {timeAgo(item.activityAt)}
                    </span>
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
