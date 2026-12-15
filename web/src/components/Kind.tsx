import {
  Eye,
  GitPullRequestArrow,
  GitPullRequestCreate,
  GitPullRequestCreateArrow,
} from "lucide-react";
import { DISPLAY_KIND_LABELS, type DisplayKind } from "../labels";
import { theme } from "../theme.css";
import * as ui from "../ui.css";

const ICONS = {
  AUTHORED_PR: GitPullRequestArrow,
  REVIEW_REQUEST: Eye,
  TRIAGE_ISSUE: GitPullRequestCreate,
  MANUAL_ISSUE: GitPullRequestCreateArrow,
};

const COLORS = {
  AUTHORED_PR: theme.color.foreground.active,
  REVIEW_REQUEST: theme.color.foreground.warning,
  TRIAGE_ISSUE: theme.color.foreground.positive,
  MANUAL_ISSUE: theme.color.foreground.default,
};

export const KindIcon = ({
  kind,
  size = 16,
}: {
  kind: DisplayKind;
  size?: number;
}) => {
  const Icon = ICONS[kind];
  return (
    <Icon
      size={size}
      color={COLORS[kind]}
      aria-label={DISPLAY_KIND_LABELS[kind]}
      style={{ flexShrink: 0 }}
    />
  );
};

export const KindBadge = ({ kind }: { kind: DisplayKind }) => (
  <span className={ui.badge} style={{ color: COLORS[kind] }}>
    <KindIcon kind={kind} size={12} /> {DISPLAY_KIND_LABELS[kind]}
  </span>
);
