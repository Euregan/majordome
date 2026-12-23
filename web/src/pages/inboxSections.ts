import {
  Archive,
  ClipboardCheck,
  Eye,
  GitMerge,
  Hourglass,
  Sparkles,
  UserPlus,
  Workflow,
  type LucideIcon,
} from "lucide-react";
import { create } from "zustand";
import { displayStatus, type DisplayStatus } from "../labels";

export type Section = {
  id:
    | "merge"
    | "reviewer"
    | "review"
    | "progress"
    | "approval"
    | "ci"
    | "watching"
    | "closed";
  title: string;
  icon: LucideIcon;
  statuses: ReadonlyArray<DisplayStatus>;
  mergeable?: boolean;
  filterable?: boolean;
  /** The status the title already says, left out of the rows' badges. Only for statuses whose badge never shows a review instead */
  implied?: DisplayStatus;
};

// A mergeable PR shows under "Ready to merge" unless Claude has something for you on it
export const SECTIONS: Array<Section> = [
  {
    id: "merge",
    title: "Ready to merge",
    icon: GitMerge,
    statuses: ["WATCHING", "DISMISSED", "DONE"],
    mergeable: true,
  },
  {
    id: "reviewer",
    title: "Needs a reviewer",
    icon: UserPlus,
    statuses: ["NO_REVIEWER"],
    implied: "NO_REVIEWER",
  },
  {
    id: "review",
    title: "Needs your review",
    icon: ClipboardCheck,
    statuses: ["READY", "FAILED"],
    filterable: true,
    implied: "READY",
  },
  {
    id: "progress",
    title: "In progress",
    icon: Sparkles,
    statuses: ["QUEUED", "RUNNING", "APPLYING"],
  },
  {
    id: "approval",
    title: "Waiting for approval",
    icon: Hourglass,
    statuses: ["WAITING_APPROVAL"],
    implied: "WAITING_APPROVAL",
  },
  {
    id: "ci",
    title: "CI running",
    icon: Workflow,
    statuses: ["CI_RUNNING"],
    implied: "CI_RUNNING",
  },
  {
    id: "watching",
    title: "Watching",
    icon: Eye,
    statuses: ["WATCHING", "DISMISSED", "DONE"],
    mergeable: false,
  },
  { id: "closed", title: "Closed", icon: Archive, statuses: ["CLOSED"] },
];

export const inSection = (
  section: Section,
  item: Parameters<typeof displayStatus>[0],
) =>
  section.statuses.includes(displayStatus(item)) &&
  (section.mergeable === undefined || item.canMerge === section.mergeable);

/** The section picked in the nav, until the inbox has scrolled to it: the inbox may not be shown or loaded yet */
export const useSectionJump = create<{
  section: Section["id"] | null;
  jumpTo: (section: Section["id"] | null) => void;
}>((set) => ({
  section: null,
  jumpTo: (section) => set({ section }),
}));
