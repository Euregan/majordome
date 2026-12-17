import { useState } from "react";
import { BookText, Lightbulb, MessagesSquare } from "lucide-react";
import {
  useDiscussGuidelineProposalMutation,
  useDismissGuidelineProposalMutation,
  useSaveGuidelineProposalMutation,
  type RunStatus,
} from "../api";
import { KIND_LABELS } from "../labels";
import { Discussion } from "./Discussion";
import { GuidelineEditor } from "./GuidelineEditor";
import { Markdown } from "./Markdown";
import * as ui from "../ui.css";
import * as css from "./Rules.css";

type Kind = keyof typeof KIND_LABELS;
type Repository = { id: string; owner: string; name: string };

/**
 * A rule Claude proposes from the user's feedback, for them to discuss with Claude, save, reword or
 * dismiss. `onDone` follows saving or dismissing.
 */
export const RuleProposal = ({
  proposal,
  onDone,
}: {
  proposal: {
    id: string;
    title: string;
    body: string;
    kind: Kind | null;
    repository: Repository | null;
    guideline: { title: string; body: string } | null;
    discussion: Array<{
      id: string;
      message: string;
      answer: string | null;
      status: RunStatus;
      error: string | null;
    }>;
  };
  onDone: () => void;
}) => {
  const [editing, setEditing] = useState(false);
  const [discussing, setDiscussing] = useState(false);
  const [discuss] = useDiscussGuidelineProposalMutation(["id"]);
  // Saving now would drop the change Claude is making to the rule
  const answering = proposal.discussion.some(
    (turn) => turn.status === "RUNNING",
  );
  const [save, saving, error] = useSaveGuidelineProposalMutation(
    ["id"],
    [async () => onDone()],
  );
  const [dismiss, dismissing] = useDismissGuidelineProposalMutation([
    async () => onDone(),
  ]);

  if (editing)
    return (
      <div className={css.proposal}>
        <GuidelineEditor
          proposalId={proposal.id}
          initial={{
            title: proposal.title,
            body: proposal.body,
            kind: proposal.kind ?? "",
            repositoryId: proposal.repository?.id ?? "",
            enabled: true,
          }}
          onDone={() => {
            setEditing(false);
            onDone();
          }}
        />
      </div>
    );

  return (
    <div className={css.proposal}>
      <div className={ui.row}>
        <Lightbulb size={14} />
        <strong>{proposal.title}</strong>
        <span className={ui.badge}>
          {proposal.guideline ? "Rewrites a rule" : "New rule"}
        </span>
        <span className={ui.badge}>
          {proposal.kind ? KIND_LABELS[proposal.kind] : "All work"}
        </span>
        <span className={ui.badge}>
          {proposal.repository
            ? `${proposal.repository.owner}/${proposal.repository.name}`
            : "All repositories"}
        </span>
      </div>
      {proposal.guideline && (
        <div className={css.current}>
          <span className={css.label}>Now: {proposal.guideline.title}</span>
          <Markdown>{proposal.guideline.body}</Markdown>
        </div>
      )}
      <div>
        {proposal.guideline && <span className={css.label}>Proposed</span>}
        <Markdown>{proposal.body}</Markdown>
      </div>
      {error && <p className={ui.error}>{error.message}</p>}
      <div className={ui.row}>
        <button
          className={ui.primary}
          disabled={saving || dismissing || answering}
          onClick={() =>
            save({
              id: proposal.id,
              title: proposal.title,
              body: proposal.body,
              kind: proposal.kind ?? undefined,
              repositoryId: proposal.repository?.id,
            }).catch(() => undefined)
          }
        >
          {saving ? "Saving…" : "Save rule"}
        </button>
        <button
          disabled={saving || dismissing || answering}
          onClick={() => setEditing(true)}
        >
          Edit
        </button>
        {!discussing && proposal.discussion.length === 0 && (
          <button
            disabled={saving || dismissing}
            onClick={() => setDiscussing(true)}
          >
            <span className={ui.row}>
              <MessagesSquare size={14} /> Discuss
            </span>
          </button>
        )}
        <button
          disabled={saving || dismissing}
          onClick={() => dismiss({ id: proposal.id }).catch(() => undefined)}
        >
          Dismiss
        </button>
      </div>
      {(discussing || proposal.discussion.length > 0) && (
        <Discussion
          turns={proposal.discussion}
          startOpen
          disabled={saving || dismissing || answering}
          placeholder="Ask Claude why, or tell it how to change the rule"
          onSend={(message) => discuss({ id: proposal.id, message })}
        />
      )}
    </div>
  );
};

/** The guidelines Claude says shaped a comment or a reply: each opens for editing where it misfired */
export const RuleChips = ({
  ids,
  guidelines,
  onSaved,
}: {
  ids: Array<string>;
  guidelines: Array<{
    id: string;
    title: string;
    body: string;
    kind: Kind | null;
    enabled: boolean;
    repository: Repository | null;
  }>;
  onSaved: () => void;
}) => {
  const [open, setOpen] = useState<string | null>(null);
  const applied = guidelines.filter((guideline) => ids.includes(guideline.id));
  if (applied.length === 0) return null;
  const editing = applied.find((guideline) => guideline.id === open);
  return (
    <div className={ui.stack}>
      <div className={ui.row}>
        {applied.map((guideline) => (
          <button
            key={guideline.id}
            className={css.chip}
            title="Claude applied this rule here. Open it to change it."
            aria-expanded={guideline.id === open}
            onClick={() => setOpen(guideline.id === open ? null : guideline.id)}
          >
            <BookText size={12} /> {guideline.title}
          </button>
        ))}
      </div>
      {editing && (
        <GuidelineEditor
          key={editing.id}
          initial={{
            id: editing.id,
            title: editing.title,
            body: editing.body,
            kind: editing.kind ?? "",
            repositoryId: editing.repository?.id ?? "",
            enabled: editing.enabled,
          }}
          onDone={() => {
            setOpen(null);
            onSaved();
          }}
        />
      )}
    </div>
  );
};
