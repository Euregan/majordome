import { useState } from "react";
import { MessageSquare } from "lucide-react";
import { PatchDiff } from "@pierre/diffs/react";
import { useResolvedColorMode } from "../colorMode";
import { theme } from "../theme.css";
import * as ui from "../ui.css";

type FileDiff = { path: string; status: string; patch: string };
type Comment = { path: string; line: number; body: string };

// Above this many files, only files with comments start expanded
const EXPAND_ALL_UP_TO = 30;

const Note = ({ body }: { body: string }) => (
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
      <MessageSquare size={12} /> Claude's comment
    </div>
    {body}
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

export const Diff = ({
  files,
  comments = [],
}: {
  files: Array<FileDiff>;
  comments?: Array<Comment>;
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
        <button onClick={() => setSplit(false)} disabled={!split}>
          Unified
        </button>
        <button onClick={() => setSplit(true)} disabled={split}>
          Split
        </button>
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
                <PatchDiff<{ body: string }, undefined>
                  patch={file.patch}
                  options={{
                    themeType: colorMode,
                    diffStyle: split ? "split" : "unified",
                    overflow: "wrap",
                    disableFileHeader: true,
                  }}
                  lineAnnotations={fileComments.map((c) => ({
                    side: "additions",
                    lineNumber: c.line,
                    metadata: { body: c.body },
                  }))}
                  renderAnnotation={(annotation) => (
                    <Note body={annotation.metadata.body} />
                  )}
                />
              ) : (
                // Binary files and mode-only changes have no hunks to render
                <p className={ui.subtle}>No textual changes to show.</p>
              ))}
          </div>
        );
      })}
    </div>
  );
};
