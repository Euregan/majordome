import { useState } from "react";
import { useRepositoriesQuery, useSaveGuidelineMutation } from "../api";
import { KIND_LABELS } from "../labels";
import * as ui from "../ui.css";

type Kind = keyof typeof KIND_LABELS;

export type GuidelineDraft = { id?: string; title: string; body: string; kind: Kind | ""; repositoryId: string; enabled: boolean };

export const GuidelineEditor = ({ initial, onDone }: { initial: GuidelineDraft; onDone: () => void }) => {
  const [draft, setDraft] = useState(initial);
  const [, , repositories] = useRepositoriesQuery(["id", "owner", "name"], { fetchPolicy: "cache-and-network" });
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
          {(repositories ?? []).map((r) => (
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
