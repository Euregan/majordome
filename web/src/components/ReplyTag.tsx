import {
  Ban,
  MessageCircle,
  MessageCircleOff,
  MessageCircleReply,
  Wrench,
} from "lucide-react";
import type { ReplyOutcome } from "../api";
import { theme } from "../theme.css";
import * as ui from "../ui.css";

const TAGS = {
  FIXED: {
    label: "Fixed",
    Icon: Wrench,
    className: ui.badge,
    color: theme.color.foreground.positive,
  },
  ANSWERED: {
    label: "Answered",
    Icon: MessageCircleReply,
    className: ui.badge,
    color: theme.color.foreground.active,
  },
  DISMISSED: {
    label: "Dismissed",
    Icon: Ban,
    className: ui.warningBadge,
    color: undefined,
  },
  // A reply from a proposal stored before outcomes were recorded
  REPLIED: {
    label: "Replied",
    Icon: MessageCircle,
    className: ui.badge,
    color: undefined,
  },
  NO_REPLY: {
    label: "No reply",
    Icon: MessageCircleOff,
    className: ui.badge,
    color: undefined,
  },
};

/** What the proposal does about a comment */
export const ReplyTag = ({
  reply,
}: {
  reply: { outcome: ReplyOutcome | null } | undefined;
}) => {
  const { label, Icon, className, color } =
    TAGS[reply ? (reply.outcome ?? "REPLIED") : "NO_REPLY"];
  return (
    <span className={className} style={{ color }}>
      <Icon size={12} /> {label}
    </span>
  );
};
