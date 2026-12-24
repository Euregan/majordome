import { useRef, useState } from "react";
import { Download, Plus, Upload } from "lucide-react";
import { Link } from "wouter";
import {
  useDeleteGuidelineMutation,
  useGuidelineProposalsSubscription,
  useGuidelinesQuery,
  useImportGuidelinesMutation,
} from "../api";
import { exportGuidelines, parseGuidelines } from "../guidelinesFile";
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
  const [, proposalsError, proposals] = useGuidelineProposalsSubscription([
    "id",
    "title",
    "body",
    "kind",
    { repository: ["id", "owner", "name"] },
    { guideline: ["title", "body"] },
    { workItem: ["id", "title"] },
    { discussion: ["id", "message", "answer", "status", "error"] },
  ]);
  const [remove] = useDeleteGuidelineMutation([async () => refetch()]);
  const [editing, setEditing] = useState<string | null>(null);
  const [importGuidelines, importing] = useImportGuidelinesMutation(
    ["imported", "duplicates", "unknownRepositories"],
    [async () => refetch()],
  );
  const [imported, setImported] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const done = () => {
    setEditing(null);
    refetch();
  };

  const importFile = async (file: File) => {
    setImported(null);
    setImportError(null);
    try {
      const result = await importGuidelines({
        guidelines: parseGuidelines(await file.text()),
      });
      setImported(
        [
          `Imported ${result.imported} guideline${result.imported === 1 ? "" : "s"}.`,
          result.duplicates > 0 &&
            `${result.duplicates} already there, left out.`,
          result.unknownRepositories.length > 0 &&
            `Left out the ones for repositories not watched here: ${result.unknownRepositories.join(", ")}. Add them in Settings and import again.`,
        ]
          .filter(Boolean)
          .join(" "),
      );
    } catch (error) {
      setImportError(
        error instanceof Error
          ? error.message
          : ((error as { message?: string } | undefined)?.message ??
              "The import failed."),
      );
    }
  };

  return (
    <div className={ui.page}>
      <div className={ui.header}>
        <h1>Guidelines</h1>
        <div className={ui.row}>
          <button
            disabled={!guidelines?.length}
            onClick={() => guidelines && exportGuidelines(guidelines)}
            title="Download every guideline as a JSON file"
          >
            <span className={ui.row}>
              <Download size={14} /> Export
            </span>
          </button>
          <button
            disabled={importing}
            onClick={() => fileInput.current?.click()}
            title="Add the guidelines of an exported JSON file"
          >
            <span className={ui.row}>
              <Upload size={14} /> {importing ? "Importing…" : "Import"}
            </span>
          </button>
          <input
            ref={fileInput}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void importFile(file);
            }}
          />
          <button onClick={() => setEditing("new")}>
            <span className={ui.row}>
              <Plus size={14} /> New guideline
            </span>
          </button>
        </div>
      </div>
      {imported && <p className={ui.notice}>{imported}</p>}
      {importError && <p className={ui.error}>{importError}</p>}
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
              <RuleProposal proposal={proposal} onDone={refetch} />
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
