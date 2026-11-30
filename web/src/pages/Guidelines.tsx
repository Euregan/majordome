import { useState } from "react";
import { Plus } from "lucide-react";
import { useDeleteGuidelineMutation, useGuidelinesQuery, useRepositoriesQuery, useSaveGuidelineMutation } from "../api";
import { Markdown } from "../components/Markdown";
import { KIND_LABELS } from "../labels";
import * as ui from "../ui.css";

type Kind = keyof typeof KIND_LABELS;

type Draft = { id?: string; title: string; body: string; kind: Kind | ""; repositoryId: string; enabled: boolean };

const EMPTY: Draft = { title: "", body: "", kind: "", repositoryId: "", enabled: true };

const Editor = ({
  initial,
  repositories,
  onDone,
}: {
  initial: Draft;
  repositories: Array<{ id: string; owner: string; name: string }>;
  onDone: () => void;
}) => {
  const [draft, setDraft] = useState(initial);
  const [save, saving, error] = useSaveGuidelineMutation(["id"], [async () => onDone()]);

  return (
    <div className={ui.stack}>
      <input placeholder="Title, e.g. Commit messages" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
      <textarea
        className={ui.textarea}
        style={{ minHeight: 140 }}
        placeholder="e.g. Use conventional commits. Never add dependencies without saying so in the summary."
        value={draft.body}
        onChange={(e) => setDraft({ ...draft, body: e.target.value })}
      />
      <div className={ui.row}>
        <select value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value as Kind | "" })}>
          <option value="">All work</option>
          {Object.entries(KIND_LABELS).map(([kind, label]) => (
            <option key={kind} value={kind}>
              {label} only
            </option>
          ))}
        </select>
        <select value={draft.repositoryId} onChange={(e) => setDraft({ ...draft, repositoryId: e.target.value })}>
          <option value="">All repositories</option>
          {repositories.map((r) => (
            <option key={r.id} value={r.id}>
              {r.owner}/{r.name}
            </option>
          ))}
        </select>
        <label className={ui.row} style={{ fontSize: 14 }}>
          <input type="checkbox" checked={draft.enabled} onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })} /> Enabled
        </label>
        <button
          className={ui.primary}
          disabled={saving || !draft.title.trim() || !draft.body.trim()}
          onClick={() =>
            save({
              id: draft.id,
              title: draft.title,
              body: draft.body,
              kind: draft.kind || undefined,
              repositoryId: draft.repositoryId || undefined,
              enabled: draft.enabled,
            }).catch(() => undefined)
          }
        >
          {saving ? "Saving…" : "Save"}
        </button>
        <button onClick={onDone}>Cancel</button>
      </div>
      {error && <p className={ui.error}>{error.message}</p>}
    </div>
  );
};

export const Guidelines = () => {
  const [, error, guidelines, refetch] = useGuidelinesQuery(
    ["id", "title", "body", "kind", "enabled", { repository: ["id", "owner", "name"] }],
    { fetchPolicy: "cache-and-network" }
  );
  const [, , repositories] = useRepositoriesQuery(["id", "owner", "name"], { fetchPolicy: "cache-and-network" });
  const [remove] = useDeleteGuidelineMutation([async () => refetch()]);
  const [editing, setEditing] = useState<string | null>(null);

  const done = () => {
    setEditing(null);
    refetch();
  };

  return (
    <div className={ui.page}>
      <div className={ui.header}>
        <h1>Guidelines</h1>
        <button onClick={() => setEditing("new")}>
          <span className={ui.row}>
            <Plus size={14} /> New guideline
          </span>
        </button>
      </div>
      <p className={ui.subtle}>
        Added to Claude Code's system prompt for every run they apply to, after the repository's own CLAUDE.md. Use them for how you
        like code written, reviews worded, or which commands to run before declaring a fix done.
      </p>
      {error && <p className={ui.error}>{error.message}</p>}

      {editing === "new" && (
        <section className={ui.card}>
          <Editor initial={EMPTY} repositories={repositories ?? []} onDone={done} />
        </section>
      )}

      {guidelines?.length === 0 && editing !== "new" && <p className={ui.subtle}>No guidelines yet.</p>}

      {guidelines?.map((g) => (
        <section key={g.id} className={ui.card} style={{ opacity: g.enabled ? 1 : 0.6 }}>
          {editing === g.id ? (
            <Editor
              initial={{ id: g.id, title: g.title, body: g.body, kind: g.kind ?? "", repositoryId: g.repository?.id ?? "", enabled: g.enabled }}
              repositories={repositories ?? []}
              onDone={done}
            />
          ) : (
            <>
              <div className={ui.spread}>
                <div className={ui.row}>
                  <strong>{g.title}</strong>
                  <span className={ui.badge}>{g.kind ? KIND_LABELS[g.kind] : "All work"}</span>
                  <span className={ui.badge}>{g.repository ? `${g.repository.owner}/${g.repository.name}` : "All repositories"}</span>
                  {!g.enabled && <span className={ui.badge}>Disabled</span>}
                </div>
                <div className={ui.row}>
                  <button onClick={() => setEditing(g.id)}>Edit</button>
                  <button onClick={() => remove({ id: g.id }).catch(() => undefined)}>Delete</button>
                </div>
              </div>
              <Markdown>{g.body}</Markdown>
            </>
          )}
        </section>
      ))}
    </div>
  );
};
