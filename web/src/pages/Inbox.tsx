import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { Link, useLocation } from "wouter";
import { BellDot, GitMerge, Plus, RefreshCw } from "lucide-react";
import {
  useAddItemMutation,
  useConnectionsQuery,
  useRefreshMutation,
  useWorkItemsSubscription,
} from "../api";
import { Status } from "../components/Status";
import { Avatar } from "../components/Avatar";
import { KindIcon } from "../components/Kind";
import {
  DISPLAY_KIND_LABELS,
  displayKind,
  displayStatus,
  plural,
  reviewSize,
  timeAgo,
  type DisplayKind,
  type DisplayStatus,
} from "../labels";
import { useShortcuts } from "../shortcuts";
import * as ui from "../ui.css";
import { Item } from "./Item";
import * as style from "./Inbox.css";
import { useListMotion } from "./useListMotion";

type Section = {
  id:
    "merge" | "review" | "progress" | "approval" | "ci" | "watching" | "closed";
  title: string;
  statuses: ReadonlyArray<DisplayStatus>;
  mergeable?: boolean;
  filterable?: boolean;
  /** The status the title already says, left out of the rows' badges. Only for statuses whose badge never shows a review instead */
  implied?: DisplayStatus;
};

// The repository only matters for an issue whose Linear team has none
const looksLikeIssue = (input: string) =>
  !/github\.com|#\d/.test(input) && /\b[A-Za-z][A-Za-z0-9]*-\d+\b/.test(input);

const AddItem = () => {
  const [, navigate] = useLocation();
  const [add, adding, addError] = useAddItemMutation(["id"], []);
  const [input, setInput] = useState("");
  const [repository, setRepository] = useState("");

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const item = await add({
      input,
      repository: (looksLikeIssue(input) && repository.trim()) || undefined,
    }).catch(() => null);
    if (item) navigate(`/items/${item.id}`);
  };

  return (
    <form className={ui.stack} onSubmit={submit}>
      <div className={style.add}>
        <input
          className={style.addInput}
          placeholder="Add a PR or Linear issue by URL or ID"
          title="A PR to fix or review (URL or owner/name#123), or a Linear issue to work on (URL or ENG-123)"
          value={input}
          onChange={(e) => setInput(e.target.value)}
        />
        {looksLikeIssue(input) && (
          <input
            className={style.repositoryInput}
            placeholder="Repository, if its team has none"
            value={repository}
            onChange={(e) => setRepository(e.target.value)}
          />
        )}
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
    id: "merge",
    title: "Ready to merge",
    statuses: ["WATCHING", "DISMISSED", "DONE"],
    mergeable: true,
  },
  {
    id: "review",
    title: "Needs your review",
    statuses: ["READY", "FAILED"],
    filterable: true,
    implied: "READY",
  },
  {
    id: "progress",
    title: "In progress",
    statuses: ["QUEUED", "RUNNING", "APPLYING"],
  },
  {
    id: "approval",
    title: "Waiting for approval",
    statuses: ["WAITING_APPROVAL"],
    implied: "WAITING_APPROVAL",
  },
  {
    id: "ci",
    title: "CI running",
    statuses: ["CI_RUNNING"],
    implied: "CI_RUNNING",
  },
  {
    id: "watching",
    title: "Watching",
    statuses: ["WATCHING", "DISMISSED", "DONE"],
    mergeable: false,
  },
  { id: "closed", title: "Closed", statuses: ["CLOSED"] },
];

// REVIEW_REQUIRED is shown as the "Waiting for approval" status instead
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
      <div className={ui.segmented}>
        {(["", ...Object.keys(DISPLAY_KIND_LABELS)] as Array<DisplayKind | "">)
          // An empty kind is no use as a filter, unless it's the one picked
          .filter((kind) => !kind || kind === filters.kind || count(kind) > 0)
          .map((kind) => (
            <button
              key={kind || "all"}
              type="button"
              aria-pressed={filters.kind === kind}
              title={kind ? DISPLAY_KIND_LABELS[kind] : undefined}
              onClick={() => onChange({ ...filters, kind })}
            >
              {kind ? (
                <>
                  <KindIcon kind={kind} size={14} />
                  <span className={style.filterLabel}>
                    {DISPLAY_KIND_LABELS[kind]}
                  </span>
                </>
              ) : (
                "All"
              )}
              <span className={ui.count}>{count(kind)}</span>
            </button>
          ))}
      </div>
      {repositories.length > 1 && (
        <select
          className={style.filterSelect}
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
          className={style.filterSelect}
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
      {active && (
        <button
          className={style.filterSelect}
          onClick={() => onChange(NO_FILTERS)}
        >
          Clear
        </button>
      )}
    </div>
  );
};

const useInboxItems = (all: boolean) =>
  useWorkItemsSubscription(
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
      "ciRunning",
      "reviewDecision",
      "approvedBy",
      "myReview",
      "author",
      { repository: ["owner", "name"] },
      {
        proposal: [
          "summary",
          "reviewEvent",
          { replies: ["threadId"] },
          { reviewComments: ["removed"] },
        ],
      },
      { diffStat: ["files", "additions", "deletions"] },
    ],
    { all },
  );

type InboxItem = NonNullable<ReturnType<typeof useInboxItems>[2]>[number];

// The summary's first line, without the markdown that would show as symbols
const headline = (markdown: string) =>
  markdown
    .trim()
    .split("\n")[0]
    .replace(/^#+\s*/, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\*\*|`/g, "");

/** What Claude prepared, so an easy proposal stands out from a heavy one */
const ProposalLine = ({ item }: { item: InboxItem }) => {
  const { proposal, diffStat } = item;
  if (!proposal) return null;
  return (
    <div className={style.proposal}>
      {diffStat && diffStat.files > 0 && (
        <span title={plural(diffStat.files, "file", "files")}>
          <span className={style.additions}>+{diffStat.additions}</span>{" "}
          <span className={style.deletions}>−{diffStat.deletions}</span>
        </span>
      )}
      {item.kind === "AUTHORED_PR" && proposal.replies.length > 0 && (
        <span>{plural(proposal.replies.length, "reply", "replies")}</span>
      )}
      {item.kind === "REVIEW_REQUEST" && (
        <span>
          {reviewSize(
            proposal.reviewEvent,
            proposal.reviewComments.filter((comment) => !comment.removed)
              .length,
          )}
        </span>
      )}
      <span className={style.summary}>{headline(proposal.summary)}</span>
    </div>
  );
};

const Row = ({
  item,
  section,
  selected,
}: {
  item: InboxItem;
  section: Section;
  selected: boolean;
}) => (
  <div data-row={item.id} className={selected ? style.selectedRow : style.row}>
    <div className={style.leading}>
      <KindIcon kind={displayKind(item)} />
      <span className={style.avatarSlot}>
        {item.author && <Avatar login={item.author} />}
      </span>
    </div>
    <div className={style.main}>
      <div className={style.titleLine}>
        <Link
          href={`/items/${item.id}`}
          className={style.title}
          aria-current={selected ? "page" : undefined}
        >
          {item.title}
        </Link>
        {item.outdated && (
          <span className={`${ui.warningBadge} ${style.newActivity}`}>
            <BellDot size={12} /> New activity
          </span>
        )}
      </div>
      <div className={style.meta}>
        {item.repository.name}
        {item.kind === "TRIAGE_ISSUE"
          ? ` · ${item.identifier}, no PR yet`
          : ` #${item.number}`}
        {item.kind === "AUTHORED_PR" && (
          <>
            {item.reviewDecision === "CHANGES_REQUESTED" &&
              " · changes requested"}
            {item.approvedBy.length > 0
              ? ` · approved by ${item.approvedBy.join(", ")}`
              : item.reviewDecision === "APPROVED" && " · approved"}
          </>
        )}
        {item.reasons.length > 0 && ` · ${item.reasons.join(" · ")}`}
        {item.status === "WATCHING" &&
          item.proposal &&
          " · Claude checked: nothing to do"}
        {item.canMerge && !section.mergeable && " · mergeable now"}
      </div>
      {item.status === "READY" && <ProposalLine item={item} />}
      <div className={style.badges}>
        {item.canMerge && section.mergeable ? (
          <a
            className={style.merge}
            href={item.url}
            target="_blank"
            rel="noreferrer"
            title="Merge on GitHub"
          >
            <GitMerge size={12} /> Merge
          </a>
        ) : (
          <Status item={item} implied={section.implied} />
        )}
      </div>
      {item.error && <div className={style.error}>{item.error}</div>}
    </div>
    <span className={style.time}>{timeAgo(item.activityAt)}</span>
  </div>
);

const Keys = ({ keys }: { keys: Array<string> }) => (
  <dt>
    {keys.map((key, index) => (
      <kbd key={index} className={ui.kbd}>
        {key}
      </kbd>
    ))}
  </dt>
);

const NothingSelected = ({ waiting }: { waiting: number }) => (
  <div className={style.nothingSelected}>
    <p>
      {waiting > 0
        ? `${plural(waiting, "item needs", "items need")} your review.`
        : "Nothing needs your review."}
    </p>
    <dl className={style.shortcuts}>
      <Keys keys={["j", "k"]} />
      <dd>Next and previous item</dd>
      <Keys keys={["e", "e"]} />
      <dd>Dismiss the proposal</dd>
      <Keys keys={["o"]} />
      <dd>Open on GitHub or Linear</dd>
      <Keys keys={["Esc"]} />
      <dd>Close the item, or leave a text field</dd>
    </dl>
  </div>
);

/** The list, and beside it the item picked in it: both stay mounted while you move between items */
export const Inbox = ({ selected }: { selected?: string }) => {
  const [, navigate] = useLocation();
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
  const [, error, items] = useInboxItems(showClosed);
  const [refresh, refreshing] = useRefreshMutation();
  const list = useRef<HTMLDivElement>(null);
  const detail = useRef<HTMLDivElement>(null);
  useListMotion(list, items);

  const groups = SECTIONS.flatMap((section) => {
    const all = (items ?? []).filter(
      (item) =>
        section.statuses.includes(displayStatus(item)) &&
        (section.mergeable === undefined ||
          item.canMerge === section.mergeable),
    );
    const shown = section.filterable
      ? all.filter((item) => matches(item, filters))
      : all;
    return all.length > 0 ? [{ section, all, shown }] : [];
  });
  const visible = groups.flatMap((group) => group.shown);
  const review = groups.find((group) => group.section.id === "review");
  const waiting = review?.all.length ?? 0;

  useEffect(() => {
    document.title = waiting > 0 ? `(${waiting}) Majordome` : "Majordome";
    return () => {
      document.title = "Majordome";
    };
  }, [waiting]);

  useEffect(() => {
    if (selected)
      list.current
        ?.querySelector(`[data-row="${CSS.escape(selected)}"]`)
        ?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  useLayoutEffect(() => {
    detail.current?.scrollTo({ top: 0 });
  }, [selected]);

  // Moving with the keyboard replaces the history entry, so Back leaves the inbox instead of retracing every step
  const move = (step: 1 | -1) => {
    const index = visible.findIndex((item) => item.id === selected);
    const next =
      index === -1
        ? visible[step === 1 ? 0 : visible.length - 1]
        : visible[index + step];
    if (next) navigate(`/items/${next.id}`, { replace: true });
  };

  // The next item needing review once this one is handled, below it if there's one
  const advance = () => {
    const pending = review?.shown ?? [];
    const index = pending.findIndex((item) => item.id === selected);
    const rest = pending.filter((item) => item.id !== selected);
    const next =
      index === -1 ? rest[0] : (rest[index] ?? rest[rest.length - 1]);
    navigate(next ? `/items/${next.id}` : "/");
  };

  useShortcuts({
    j: () => move(1),
    k: () => move(-1),
    Escape: () => selected && navigate("/"),
  });

  return (
    <div className={style.workspace} data-selected={selected !== undefined}>
      <div ref={list} className={style.listPane}>
        <div className={style.listHeader}>
          <h1>Inbox</h1>
          <div className={ui.row}>
            <label className={ui.row}>
              <input
                type="checkbox"
                checked={showClosed}
                onChange={(e) => setShowClosed(e.target.checked)}
              />
              Show closed
            </label>
            <button
              onClick={() => refresh(undefined).catch(() => undefined)}
              disabled={refreshing}
            >
              <span className={ui.row}>
                <RefreshCw
                  size={14}
                  className={refreshing ? ui.spin : undefined}
                />
                {refreshing ? "Checking…" : "Check now"}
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

        {groups.map(({ section, all, shown }) => (
          <section key={section.id} className={style.section}>
            <h2 className={style.sectionHeader}>
              {section.title}
              <span className={ui.count}>{all.length}</span>
            </h2>
            {section.filterable && (
              <FilterBar
                items={all}
                filters={filters}
                onChange={changeFilters}
              />
            )}
            {shown.length === 0 ? (
              <p className={ui.subtle}>Nothing matches these filters.</p>
            ) : (
              <div className={style.list}>
                {shown.map((item) => (
                  <Row
                    key={item.id}
                    item={item}
                    section={section}
                    selected={item.id === selected}
                  />
                ))}
              </div>
            )}
          </section>
        ))}
      </div>

      <div ref={detail} className={style.detailPane}>
        <div className={style.detailColumn}>
          {selected ? (
            <Item key={selected} id={selected} onDone={advance} />
          ) : (
            <NothingSelected waiting={waiting} />
          )}
        </div>
      </div>
    </div>
  );
};
