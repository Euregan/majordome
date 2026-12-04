import { useState } from "react";
import { MessagesSquare } from "lucide-react";
import type { RunStatus } from "../api";
import { Markdown } from "./Markdown";
import * as ui from "../ui.css";
import * as css from "./Discussion.css";

/** The user's back-and-forth with Claude about a review thread. As it answers, Claude can change the code and its reply. */
export const Discussion = ({
  turns,
  disabled,
  onSend,
}: {
  turns: Array<{
    id: string;
    message: string;
    answer: string | null;
    status: RunStatus;
    error: string | null;
  }>;
  disabled: boolean;
  onSend: (message: string) => Promise<unknown>;
}) => {
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open && turns.length === 0)
    return (
      <div className={css.discussion}>
        <div>
          <button disabled={disabled} onClick={() => setOpen(true)}>
            <span className={ui.row}>
              <MessagesSquare size={14} /> Discuss with Claude
            </span>
          </button>
        </div>
      </div>
    );

  const send = async () => {
    setSending(true);
    setError(null);
    await onSend(message)
      .then(() => setMessage(""))
      .catch((error: Error) => setError(error.message));
    setSending(false);
  };

  return (
    <div className={css.discussion}>
      {turns.map((turn) => (
        <div key={turn.id} className={ui.stack}>
          <div className={css.yours}>
            <span className={css.author}>You</span>
            <p className={ui.prose}>{turn.message}</p>
          </div>
          <div className={css.message}>
            <span className={css.author}>Claude</span>
            {turn.answer !== null ? (
              <Markdown>{turn.answer}</Markdown>
            ) : turn.status === "RUNNING" ? (
              <span className={ui.subtle}>Working on it…</span>
            ) : turn.status === "CANCELLED" ? (
              <span className={ui.subtle}>Stopped before answering</span>
            ) : (
              <span className={ui.error}>{turn.error ?? "No answer"}</span>
            )}
          </div>
        </div>
      ))}
      <textarea
        className={ui.textarea}
        placeholder="Ask Claude why, or tell it what to change in the code or the reply"
        value={message}
        disabled={disabled || sending}
        onChange={(e) => setMessage(e.target.value)}
      />
      {error && <p className={ui.error}>{error}</p>}
      <div>
        <button
          disabled={disabled || sending || !message.trim()}
          onClick={send}
        >
          {sending ? "Sending…" : "Send"}
        </button>
      </div>
    </div>
  );
};
