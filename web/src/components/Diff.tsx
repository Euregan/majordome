import { useState } from "react";
import { PatchDiff } from "@pierre/diffs/react";
import { useResolvedColorMode } from "../colorMode";
import * as ui from "../ui.css";

type FileDiff = { path: string; status: string; patch: string };

export const Diff = ({ files }: { files: Array<FileDiff> }) => {
  const colorMode = useResolvedColorMode();
  const [split, setSplit] = useState(false);

  if (files.length === 0) return <p className={ui.subtle}>No file changes.</p>;

  return (
    <div className={ui.stack}>
      <div className={ui.row}>
        <button onClick={() => setSplit(false)} disabled={!split}>
          Unified
        </button>
        <button onClick={() => setSplit(true)} disabled={split}>
          Split
        </button>
      </div>
      {files.map((file) =>
        file.patch.includes("@@") ? (
          <PatchDiff
            key={file.path}
            patch={file.patch}
            options={{ themeType: colorMode, diffStyle: split ? "split" : "unified", overflow: "wrap" }}
          />
        ) : (
          // Binary files and mode-only changes have no hunks to render
          <div key={file.path} className={ui.spread}>
            <span className={ui.mono}>{file.path}</span>
            <span className={ui.badge}>{file.status}</span>
          </div>
        )
      )}
    </div>
  );
};
