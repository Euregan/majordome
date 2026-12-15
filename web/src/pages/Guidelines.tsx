import { useState } from "react";
import { Plus } from "lucide-react";
import { Link } from "wouter";
import {
  useDeleteGuidelineMutation,
  useGuidelineProposalsQuery,
  useGuidelinesQuery,
} from "../api";
import { RuleProposal } from "../components/Rules";
import {
  GuidelineEditor,
  type GuidelineDraft,
} from "../components/GuidelineEditor";
import { Markdown } from "../components/Markdown";
import { KIND_LABELS } from "../labels";
import * as ui from "../ui.css";

const EMPTY: GuidelineDraft = {
  title: "",
  body: "",
  kind: "",
  repositoryId: "",
  enabled: true,
};

export const Guidelines = () => {
  const [, error, guidelines, refetch] = useGuidelinesQuery(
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
  const [, proposalsError, proposals, refetchProposals] =
    useGuidelineProposalsQuery(
      [
        "id",
        "title",
        "body",
        "kind",
        { repository: ["id", "owner", "name"] },
        { guideline: ["title", "body"] },
        { workItem: ["id", "title"] },
      ],
      { fetchPolicy: "cache-and-network" },
    );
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
        Added to Claude Code's system prompt for every run they apply to, after
        the repository's own CLAUDE.md. Use them for how you like code written,
        reviews worded, or which commands to run before declaring a fix done.
      </p>
      {(error ?? proposalsError) && (
        <p className={ui.error}>{(error ?? proposalsError)?.message}</p>
      )}

      {proposals && proposals.length > 0 && (
        <section className={ui.card}>
          <h2>Proposed by Claude</h2>
          <p className={ui.subtle}>
            From your feedback on its work. Nothing here applies until you save
            it.
          </p>
          {proposals.map((proposal) => (
            <div key={proposal.id} className={ui.stack}>
              <Link
                href={`/items/${proposal.workItem.id}`}
                className={ui.subtle}
              >
                From {proposal.workItem.title}
              </Link>
              <RuleProposal
                proposal={proposal}
                onDone={() => {
                  refetchProposals();
                  refetch();
                }}
              />
            </div>
          ))}
        </section>
      )}

      {editing === "new" && (
        <section className={ui.card}>
          <GuidelineEditor initial={EMPTY} onDone={done} />
        </section>
      )}

      {guidelines?.length === 0 && editing !== "new" && (
        <p className={ui.subtle}>No guidelines yet.</p>
      )}

      {guidelines?.map((g) => (
        <section
          key={g.id}
          className={ui.card}
          style={{ opacity: g.enabled ? 1 : 0.6 }}
        >
          {editing === g.id ? (
            <GuidelineEditor
              initial={{
                id: g.id,
                title: g.title,
                body: g.body,
                kind: g.kind ?? "",
                repositoryId: g.repository?.id ?? "",
                enabled: g.enabled,
              }}
              onDone={done}
            />
          ) : (
            <>
              <div className={ui.spread}>
                <div className={ui.row}>
                  <strong>{g.title}</strong>
                  <span className={ui.badge}>
                    {g.kind ? KIND_LABELS[g.kind] : "All work"}
                  </span>
                  <span className={ui.badge}>
                    {g.repository
                      ? `${g.repository.owner}/${g.repository.name}`
                      : "All repositories"}
                  </span>
                  {!g.enabled && <span className={ui.badge}>Disabled</span>}
                </div>
                <div className={ui.row}>
                  <button onClick={() => setEditing(g.id)}>Edit</button>
                  <button
                    onClick={() => remove({ id: g.id }).catch(() => undefined)}
                  >
                    Delete
                  </button>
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
