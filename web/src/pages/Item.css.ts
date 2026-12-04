import { globalStyle, style } from "@vanilla-extract/css";
import { contentWidth } from "../App.css";
import { theme } from "../theme.css";

export const section = style({
  display: "flex",
  flexDirection: "column",
  gap: theme.spacing.medium,
  marginTop: theme.spacing.small,
});

export const overview = style({
  display: "grid",
  gridTemplateColumns:
    "max-content fit-content(40%) minmax(0, 1fr) max-content",
  columnGap: theme.spacing.medium,
  border: theme.border.subtle,
  borderRadius: 8,
  overflow: "hidden",
});

// Each row spans the overview's columns, so the tags, locations and excerpts line up
export const overviewRow = style({
  display: "grid",
  gridColumn: "1 / -1",
  gridTemplateColumns: "subgrid",
  alignItems: "center",
  padding: `${theme.spacing.small} ${theme.spacing.medium}`,
  color: theme.color.foreground.default,
  textDecoration: "none",
  selectors: { "&:hover": { background: theme.color.background.hover } },
});

globalStyle(`${overviewRow} + ${overviewRow}`, {
  borderTop: theme.border.subtle,
});

export const ellipsis = style({
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

export const thread = style({
  border: theme.border.subtle,
  borderRadius: 8,
  overflow: "hidden",
  scrollMarginTop: theme.spacing.medium,
});

// Positions the code panel beside the thread: the thread itself clips its overflow for its rounded corners
export const threadSlot = style({
  position: "relative",
  scrollMarginTop: theme.spacing.medium,
});

export const threadHeader = style({
  padding: `${theme.spacing.small} ${theme.spacing.medium}`,
  background: theme.color.background.page,
  borderBottom: theme.border.subtle,
});

globalStyle(`summary${threadHeader}`, { cursor: "pointer" });

// Scrolls from the bottom up, to start on the commented line that ends the hunk
export const code = style({
  display: "flex",
  flexDirection: "column-reverse",
  maxHeight: 320,
  overflowY: "auto",
  borderBottom: theme.border.subtle,
  "@media": {
    // Room for a 400px panel in the margin on each side of the page column
    [`screen and (min-width: ${contentWidth + 800}px)`]: {
      position: "absolute",
      top: 0,
      left: `calc(100% + ${theme.spacing.large})`,
      // Fills the margin right of the thread, which is centered in the viewport
      width: `calc(50vw - 50% - ${theme.spacing.large} * 2)`,
      maxHeight: "100%",
      border: theme.border.subtle,
      borderRadius: 8,
      background: theme.color.background.card,
    },
  },
});

export const comments = style({ maxHeight: 420, overflowY: "auto" });

export const comment = style({
  display: "flex",
  flexDirection: "column",
  gap: theme.spacing.small,
  padding: theme.spacing.medium,
});

globalStyle(`${comment} + ${comment}`, { borderTop: theme.border.subtle });

export const reply = style({
  display: "flex",
  flexDirection: "column",
  gap: theme.spacing.small,
  padding: theme.spacing.medium,
  background: theme.color.background.page,
  borderTop: theme.border.subtle,
});

export const fileDiscussion = style({
  border: theme.border.subtle,
  borderRadius: 8,
  overflow: "hidden",
});
