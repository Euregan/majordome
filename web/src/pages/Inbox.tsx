import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { Link, useLocation } from "wouter";
import {
  BellDot,
  Check,
  CircleX,
  FileDiff,
  Flag,
  GitMerge,
  MessageCircle,
  MessagesSquare,
  Plus,
  RefreshCw,
  Sparkles,
  TriangleAlert,
  Users,
} from "lucide-react";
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
  compactNumber,
  DISPLAY_KIND_LABELS,
  displayKind,
  plural,
  statusBadge,
  timeAgo,
  type DisplayKind,
} from "../labels";
import { useShortcuts } from "../shortcuts";
import * as ui from "../ui.css";
import { Item } from "./Item";
import {
  SECTIONS,
  inSection,
  useSectionJump,
  type Section,
} from "./inboxSections";
import * as style from "./Inbox.css";
import { useListMotion } from "./useListMotion";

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
      {
        signals: [
          "threads",
          "comments",
          "failingChecks",
          "conflicting",
          "priority",
        ],
      },
      "outdated",
      "error",
      "activityAt",
      "canMerge",
      "needsReviewer",
      "ciRunning",
      "reviewDecision",
      "approvedBy",
      "myReview",
      "author",
      "requestedFrom",
      { repository: ["owner", "name"] },
      {
        proposal: ["reviewEvent", { replies: ["threadId"] }],
      },
      { diffStat: ["files", "additions", "deletions"] },
      { pullStat: ["files", "additions", "deletions"] },
    ],
    { all },
  );

type InboxItem = NonNullable<ReturnType<typeof useInboxItems>[2]>[number];

/** A diff's size, compact past a thousand lines */
const LineCounts = ({
  stat,
  colored,
}: {
  stat: { files: number; additions: number; deletions: number };
  colored: boolean;
}) => (
  <span className={style.counts}>
    <span className={colored ? style.additions : undefined}>
      +{compactNumber(stat.additions)}
    </span>{" "}
    <span className={colored ? style.deletions : undefined}>
      −{compactNumber(stat.deletions)}
    </span>
  </span>
);

const VERDICTS = {
  APPROVE: { label: "Approve", className: style.additions },
  REQUEST_CHANGES: { label: "Request changes", className: style.deletions },
  COMMENT: { label: "Comment", className: undefined },
};

/** What Claude prepared, in a word or a number, so an easy proposal stands out from a heavy one: the item has the rest */
const ProposalLine = ({ item }: { item: InboxItem }) => {
  const { proposal, diffStat } = item;
  if (!proposal) return null;
  const verdict =
    item.kind === "REVIEW_REQUEST" && proposal.reviewEvent
      ? VERDICTS[proposal.reviewEvent]
      : null;
  const changed = diffStat !== null && diffStat.files > 0;
  const replies = item.kind === "AUTHORED_PR" ? proposal.replies.length : 0;
  // A fix that changed nothing, with nothing to post, has nothing to show here
  if (!verdict && !changed && replies === 0) return null;
  return (
    <div className={style.proposal}>
      <Sparkles size={12} className={style.claude} aria-label="Claude" />
      {changed && <LineCounts stat={diffStat} colored />}
      {replies > 0 && <span>{plural(replies, "reply", "replies")}</span>}
      {verdict && <span className={verdict.className}>{verdict.label}</span>}
    </div>
  );
};

/**
 * Names what it wraps the moment the pointer is on it: a face says who it is without a click.
 * Above the row's link, which covers the row, so it links to the item too. The name goes in a
 * portal, as the row's lines clip what overflows them.
 */
const Named = ({
  name,
  href,
  children,
}: {
  name: string;
  href: string;
  children: ReactNode;
}) => {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  return (
    <Link
      href={href}
      tabIndex={-1}
      className={style.named}
      onPointerEnter={(event) => {
        // A tap opens the item: there's no hover to name it on
        if (event.pointerType === "touch") return;
        const box = event.currentTarget.getBoundingClientRect();
        setAt({ x: box.left + box.width / 2, y: box.top });
      }}
      onPointerLeave={() => setAt(null)}
    >
      {children}
      {at &&
        createPortal(
          <span
            role="tooltip"
            className={style.tooltip}
            style={{ left: at.x, top: at.y }}
          >
            {name}
          </span>,
          document.body,
        )}
    </Link>
  );
};

/** A few people (logins) by their faces and teams (org/slug) by their names, each named in full on hover */
const People = ({
  who,
  lead,
  href,
}: {
  who: Array<string>;
  lead: ReactNode;
  href: string;
}) => {
  const teams = who.filter((name) => name.includes("/"));
  const people = who.filter((name) => !name.includes("/"));
  const hidden = people.slice(3);
  return (
    <span className={style.people}>
      {lead}
      {teams.map((team) => (
        <Named key={team} name={team} href={href}>
          <span className={style.team}>
            <Users size={12} />
            {team.split("/")[1]}
          </span>
        </Named>
      ))}
      {people.length > 0 && (
        <span className={style.faces}>
          {people.slice(0, 3).map((login) => (
            <Named key={login} name={login} href={href}>
              <Avatar login={login} size={16} named={false} />
            </Named>
          ))}
          {hidden.length > 0 && (
            <Named name={hidden.join(", ")} href={href}>
              <span className={style.more}>+{hidden.length}</span>
            </Named>
          )}
        </span>
      )}
    </span>
  );
};

/** What the item is waiting on, in a word each */
const SignalChips = ({ signals }: { signals: InboxItem["signals"] }) => (
  <>
    {signals.threads > 0 && (
      <span className={style.chip}>
        <MessagesSquare size={12} />
        {plural(signals.threads, "thread", "threads")}
      </span>
    )}
    {signals.comments > 0 && (
      <span className={style.chip}>
        <MessageCircle size={12} />
        {plural(signals.comments, "comment", "comments")}
      </span>
    )}
    {signals.failingChecks.length > 0 && (
      <span className={style.negativeChip}>
        <CircleX size={12} /> CI failing
      </span>
    )}
    {signals.conflicting && (
      <span className={style.warningChip}>
        <TriangleAlert size={12} /> Conflicts
      </span>
    )}
    {signals.priority && (
      <span
        className={
          ["Urgent", "High"].includes(signals.priority)
            ? style.warningChip
            : style.chip
        }
      >
        <Flag size={12} /> {signals.priority}
      </span>
    )}
  </>
);

const Row = ({
  item,
  section,
  selected,
}: {
  item: InboxItem;
  section: Section;
  selected: boolean;
}) => {
  const badge = statusBadge(item);
  // Said by the status badge on an idle PR; a section of busy ones would hide it
  const changesRequested =
    item.kind === "AUTHORED_PR" &&
    item.reviewDecision === "CHANGES_REQUESTED" &&
    (badge.status === section.implied || badge.label !== "Changes requested");
  const href = `/items/${item.id}`;
  const approved =
    item.kind === "AUTHORED_PR" && item.reviewDecision === "APPROVED";

  return (
    <div
      data-row={item.id}
      className={selected ? style.selectedRow : style.row}
    >
      <div className={style.leading}>
        <KindIcon kind={displayKind(item)} />
        <span className={style.avatarSlot}>
          {item.author && (
            <Named name={item.author} href={href}>
              <Avatar login={item.author} named={false} />
            </Named>
          )}
        </span>
      </div>
      <div className={style.main}>
        <div className={style.titleLine}>
          <Link
            href={href}
            className={style.title}
            aria-current={selected ? "page" : undefined}
          >
            {item.title}
          </Link>
        </div>
        <div className={style.facts}>
          <span className={style.place}>
            {item.repository.name}
            {item.kind === "TRIAGE_ISSUE"
              ? ` ${item.identifier}`
              : ` #${item.number}`}
          </span>
          {item.pullStat && <LineCounts stat={item.pullStat} colored={false} />}
          {item.requestedFrom.length > 0 && (
            <People who={item.requestedFrom} lead="for" href={href} />
          )}
          {item.kind === "AUTHORED_PR" &&
            (item.approvedBy.length > 0 ? (
              <People
                href={href}
                who={item.approvedBy}
                lead={
                  <Check
                    size={12}
                    className={style.additions}
                    aria-label="Approved by"
                  />
                }
              />
            ) : (
              approved && (
                <span className={style.people}>
                  <Check size={12} className={style.additions} /> approved
                </span>
              )
            ))}
        </div>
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
          {item.outdated && (
            <span className={ui.warningBadge}>
              <BellDot size={12} /> New activity
            </span>
          )}
          <SignalChips signals={item.signals} />
          {changesRequested && (
            <span className={style.negativeChip}>
              <FileDiff size={12} /> Changes requested
            </span>
          )}
          {item.canMerge && !section.mergeable && (
            <span className={style.positiveChip}>
              <GitMerge size={12} /> Mergeable
            </span>
          )}
        </div>
        {item.status === "READY" && <ProposalLine item={item} />}
        {item.error && <div className={style.error}>{item.error}</div>}
      </div>
      <span className={style.time}>{timeAgo(item.activityAt)}</span>
    </div>
  );
};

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
    const all = (items ?? []).filter((item) => inSection(section, item));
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

  const { section: jump, jumpTo } = useSectionJump();
  useEffect(() => {
    if (!jump || !items) return;
    // On one pane, the open item hides the list
    if (!list.current?.checkVisibility()) {
      navigate("/");
      return;
    }
    list.current.querySelector(`[data-section="${jump}"]`)?.scrollIntoView({
      block: "start",
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "auto"
        : "smooth",
    });
    jumpTo(null);
  }, [jump, jumpTo, items, selected, navigate]);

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
          <section
            key={section.id}
            data-section={section.id}
            className={style.section}
          >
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
