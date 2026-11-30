import { Eye, GitPullRequestArrow, GitPullRequestCreate } from "lucide-react";
import { KIND_LABELS } from "../labels";
import { theme } from "../theme.css";
import * as ui from "../ui.css";

type Kind = keyof typeof KIND_LABELS;

const ICONS = {
  AUTHORED_PR: GitPullRequestArrow,
  REVIEW_REQUEST: Eye,
  TRIAGE_ISSUE: GitPullRequestCreate,
};

const COLORS = {
  AUTHORED_PR: theme.color.foreground.active,
  REVIEW_REQUEST: theme.color.foreground.warning,
  TRIAGE_ISSUE: theme.color.foreground.positive,
};

export const KindBadge = ({ kind }: { kind: Kind }) => {
  const Icon = ICONS[kind];
  return (
    <span className={ui.badge} style={{ color: COLORS[kind] }}>
      <Icon size={12} /> {KIND_LABELS[kind]}
    </span>
  );
};
