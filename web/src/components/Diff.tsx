import { useState, type ReactNode } from "react";
import { MessageSquare, MessagesSquare, Undo2 } from "lucide-react";
import type { DiffLineAnnotation } from "@pierre/diffs";
import { PatchDiff } from "@pierre/diffs/react";
import { useResolvedColorMode } from "../colorMode";
import { theme } from "../theme.css";
import * as ui from "../ui.css";

type FileDiff = { path: string; status: string; patch: string };
type Comment = {
  id: string;
  path: string;
  line: number;
  body: string;
  mine: boolean;
  deleted: boolean;
};

// Above this many files, only files with comments start expanded
const EXPAND_ALL_UP_TO = 30;

const Note = ({
  comment,
  onChange,
  onRemove,
}: {
  comment: Comment;
  /** Given for a comment of the user's that can still be edited */
  onChange?: (body: string) => void;
  onRemove?: () => void;
}) => (
  <div
    style={{
      margin: "6px 12px",
      padding: "8px 10px",
      borderRadius: 6,
      border: theme.border.default,
      background: theme.color.background.card,
      color: theme.color.foreground.default,
      fontFamily: theme.font.main,
      fontSize: 13,
      whiteSpace: "pre-wrap",
    }}
  >
    <div
      className={ui.row}
      style={{
        color: theme.color.foreground.active,
        fontWeight: 600,
        marginBottom: 4,
      }}
    >
      <MessageSquare size={12} />{" "}
      {comment.mine ? "Your comment" : "Claude's comment"}
      {onRemove && (
        <button style={{ marginLeft: "auto" }} onClick={onRemove}>
          Remove
        </button>
      )}
    </div>
    {onChange ? (
      <textarea
        className={ui.textarea}
        // A comment just added from the gutter is written right away
        autoFocus={!comment.body}
        placeholder="Your comment. Claude learns from it once the review is submitted"
        value={comment.body}
        onChange={(e) => onChange(e.target.value)}
      />
    ) : (
      comment.body
    )}
  </div>
);

const HunkActions = ({ children }: { children: ReactNode }) => (
  <div
    style={{
      display: "flex",
      gap: theme.spacing.small,
      padding: `${theme.spacing.tiny} ${theme.spacing.small}`,
      fontFamily: theme.font.main,
    }}
  >
    {children}
  </div>
);

// GitHub cuts a review comment's hunk at the commented line, so the line counts in its header are too high
const hunkPatch = (path: string, hunk: string) => {
  const lines = hunk.split("\n").slice(1);
  const count = (sign: string) =>
    lines.filter((line) => line[0] === " " || line[0] === sign).length;
  return `--- ${path}\n+++ ${path}\n${hunk.replace(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/, `@@ -$1,${count("-")} +$2,${count("+")} @@`)}`;
};

export const Hunk = ({ path, hunk }: { path: string; hunk: string }) => {
  const colorMode = useResolvedColorMode();
  return (
    <PatchDiff
      patch={hunkPatch(path, hunk)}
      options={{
        themeType: colorMode,
        diffStyle: "unified",
        overflow: "wrap",
        disableFileHeader: true,
        hunkSeparators: "simple",
      }}
    />
  );
};

type Annotation =
  { type: "comment"; comment: Comment } | { type: "hunk"; hunk: string };

// The line right above the hunk's first change; 0, above the whole file, when the hunk has no leading context
const hunkAnnotation = (hunk: string): DiffLineAnnotation<Annotation> => {
  const [header, ...lines] = hunk.split("\n");
  const start = Number(header.match(/\+(\d+)/)?.[1]);
  const metadata = { type: "hunk", hunk } satisfies Annotation;
  // Nothing is left of the file: there are no additions to attach to
  if (start === 0) return { side: "deletions", lineNumber: 0, metadata };
  return {
    side: "additions",
    lineNumber: start - 1 + lines.findIndex((line) => !line.startsWith(" ")),
    metadata,
  };
};

export const Diff = ({
  files,
  comments = [],
  onDiscard,
  discardDisabled = false,
  onDiscuss,
  onComment,
  onCommentChange,
  onCommentRemove,
  footer,
}: {
  files: Array<FileDiff>;
  comments?: Array<Comment>;
  onDiscard?: (path: string, hunk: string) => void;
  discardDisabled?: boolean;
  onDiscuss?: (path: string, hunk: string) => void;
  /** Adds a comment of the user's on a line: one the PR removes when `deleted` */
  onComment?: (path: string, line: number, deleted: boolean) => void;
  onCommentChange?: (id: string, body: string) => void;
  onCommentRemove?: (id: string) => void;
  /** Shown under a file's changes, even when the file is collapsed */
  footer?: (path: string) => ReactNode;
}) => {
  const colorMode = useResolvedColorMode();
  const [split, setSplit] = useState(false);
  const commented = new Set(comments.map((c) => c.path));
  const [open, setOpen] = useState<Set<string>>(
    () =>
      new Set(
        files.length <= EXPAND_ALL_UP_TO
          ? files.map((f) => f.path)
          : files.filter((f) => commented.has(f.path)).map((f) => f.path),
      ),
  );

  if (files.length === 0) return <p className={ui.subtle}>No file changes.</p>;

  const toggle = (path: string) =>
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });

  return (
    <div className={ui.stack}>
      <div className={ui.row}>
        <div className={ui.segmented}>
          <button aria-pressed={!split} onClick={() => setSplit(false)}>
            Unified
          </button>
          <button aria-pressed={split} onClick={() => setSplit(true)}>
            Split
          </button>
        </div>
        <button onClick={() => setOpen(new Set(files.map((f) => f.path)))}>
          Expand all
        </button>
        <button onClick={() => setOpen(new Set())}>Collapse all</button>
        <span className={ui.subtle}>
          {files.length} file{files.length > 1 ? "s" : ""}
          {comments.length > 0 &&
            ` · ${comments.length} comment${comments.length > 1 ? "s" : ""}`}
        </span>
      </div>
      {files.map((file) => {
        const fileComments = comments.filter((c) => c.path === file.path);
        const expanded = open.has(file.path);
        // A merged file's hunks include the base's changes, which aren't the proposal's to discard
        const discardable = onDiscard && file.status !== "merged";
        const hunks =
          discardable || onDiscuss
            ? file.patch.split(/(?<=\n)(?=@@ )/).slice(1)
            : [];
        return (
          <div key={file.path} className={ui.stack} style={{ gap: 4 }}>
            <div
              className={ui.spread}
              style={{ cursor: "pointer" }}
              onClick={() => toggle(file.path)}
            >
              <span className={ui.mono}>
                {expanded ? "▾" : "▸"} {file.path}
              </span>
              <span className={ui.row}>
                {fileComments.length > 0 && (
                  <span
                    className={ui.badge}
                    style={{ color: theme.color.foreground.active }}
                  >
                    <MessageSquare size={12} /> {fileComments.length}
                  </span>
                )}
                <span className={ui.badge}>{file.status}</span>
              </span>
            </div>
            {expanded &&
              (file.patch.includes("@@") ? (
                <PatchDiff<Annotation, undefined>
                  patch={file.patch}
                  options={{
                    themeType: colorMode,
                    diffStyle: split ? "split" : "unified",
                    overflow: "wrap",
                    disableFileHeader: true,
                    enableGutterUtility: !!onComment,
                    onGutterUtilityClick:
                      onComment &&
                      ((range) =>
                        onComment(
                          file.path,
                          range.end,
                          (range.endSide ?? range.side) === "deletions",
                        )),
                  }}
                  lineAnnotations={[
                    ...fileComments.map<DiffLineAnnotation<Annotation>>(
                      (c) => ({
                        side: c.deleted ? "deletions" : "additions",
                        lineNumber: c.line,
                        metadata: { type: "comment", comment: c },
                      }),
                    ),
                    ...hunks.map(hunkAnnotation),
                  ]}
                  renderAnnotation={({ metadata }) =>
                    metadata.type === "comment" ? (
                      <Note
                        comment={metadata.comment}
                        {...(metadata.comment.mine && {
                          onChange:
                            onCommentChange &&
                            ((body) =>
                              onCommentChange(metadata.comment.id, body)),
                          onRemove:
                            onCommentRemove &&
                            (() => onCommentRemove(metadata.comment.id)),
                        })}
                      />
                    ) : (
                      <HunkActions>
                        {discardable && (
                          <button
                            disabled={discardDisabled}
                            onClick={() => onDiscard(file.path, metadata.hunk)}
                          >
                            <span className={ui.row}>
                              <Undo2 size={14} /> Discard hunk
                            </span>
                          </button>
                        )}
                        {onDiscuss && (
                          <button
                            onClick={() => onDiscuss(file.path, metadata.hunk)}
                          >
                            <span className={ui.row}>
                              <MessagesSquare size={14} /> Discuss
                            </span>
                          </button>
                        )}
                      </HunkActions>
                    )
                  }
                />
              ) : (
                // Binary files and mode-only changes have no hunks to render
                <p className={ui.subtle}>No textual changes to show.</p>
              ))}
            {footer?.(file.path)}
          </div>
        );
      })}
    </div>
  );
};
