import { globalStyle, style } from "@vanilla-extract/css";
import { contentWidth } from "../App.css";
import { theme } from "../theme.css";
import { detailContainer } from "./Inbox.css";

// Beside the list, the list is the way back
export const back = style({
  "@media": { "screen and (min-width: 961px)": { display: "none" } },
});

export const heading = style({
  display: "flex",
  flexDirection: "column",
  gap: theme.spacing.small,
});

export const title = style({ fontSize: 20, textWrap: "balance" });

const factGap = `calc(${theme.spacing.small} + ${theme.spacing.tiny})`;

// Each fact keeps its words together, so a line only breaks between facts. Every fact has a dot in
// the gap before it, and the clip hides the dots left of a line's first fact: a wrapped line never
// starts with one. The clip leaves room for a focus outline.
export const factLine = style({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  columnGap: factGap,
  rowGap: 2,
  clipPath: "inset(-3px)",
});

globalStyle(`${factLine} > *`, {
  position: "relative",
  display: "inline-flex",
  alignItems: "center",
  gap: theme.spacing.tiny,
  whiteSpace: "nowrap",
  minWidth: 0,
});

globalStyle(`${factLine} > :empty`, { display: "none" });

globalStyle(`${factLine} > *::before`, {
  content: '"·"',
  position: "absolute",
  right: "100%",
  width: factGap,
  textAlign: "center",
  color: theme.color.foreground.subtle,
});

export const source = style({
  textDecoration: "none",
  selectors: { "&:hover": { textDecoration: "underline" } },
});

// In ch, so in a monospace font the box ends on a character and the ellipsis sits flush
export const branch = style({
  overflow: "hidden",
  textOverflow: "ellipsis",
  maxWidth: "32ch",
});

export const approved = style({ color: theme.color.foreground.positive });

// Hidden when none of its lines has anything to say, so it leaves no gap in the card
export const facts = style({
  display: "flex",
  flexDirection: "column",
  gap: theme.spacing.tiny,
  selectors: {
    "&:not(:has(> :not(:empty)))": { display: "none" },
  },
});

export const changeSize = style([
  factLine,
  { fontSize: 14, selectors: { "&:empty": { display: "none" } } },
]);

export const additions = style({
  color: theme.color.foreground.positive,
  fontVariantNumeric: "tabular-nums",
});

export const deletions = style({
  color: theme.color.foreground.negative,
  fontVariantNumeric: "tabular-nums",
});

// The decision stays in reach while you read what it's about
export const decision = style({
  position: "sticky",
  bottom: theme.spacing.medium,
  zIndex: 3,
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  flexWrap: "wrap",
  gap: theme.spacing.medium,
  padding: `12px ${theme.spacing.medium}`,
  background: theme.color.background.card,
  border: theme.border.subtle,
  borderRadius: 10,
  boxShadow: theme.shadow.floating,
});

export const decisionText = style({
  display: "flex",
  flexDirection: "column",
  gap: 2,
  flex: "1 1 240px",
  minWidth: 0,
  fontSize: 13,
  color: theme.color.foreground.subtle,
});

export const decisionActions = style({
  display: "flex",
  gap: theme.spacing.small,
  marginLeft: "auto",
});

globalStyle(`${decision} button`, { font: "inherit", fontSize: 14 });

export const armed = style({});

globalStyle(`button${armed}, button${armed}:hover:not(:disabled)`, {
  background: theme.color.background.warning,
  borderColor: theme.color.foreground.warning,
  color: theme.color.foreground.warning,
});

export const runToggle = style({
  display: "flex",
  alignItems: "center",
  gap: theme.spacing.small,
  width: `calc(100% + ${theme.spacing.small} * 2)`,
  margin: `0 calc(${theme.spacing.small} * -1)`,
  padding: `6px ${theme.spacing.small}`,
  border: "none",
  background: "none",
  textAlign: "left",
  // A full-width row shrinking on press would look like it was moving
  selectors: { "&:active:not(:disabled)": { transform: "none" } },
});

globalStyle(`${runToggle}:hover:not(:disabled)`, {
  "@media": {
    "(hover: hover) and (pointer: fine)": {
      background: theme.color.background.rowHover,
    },
  },
});

// The header of an inline comment of the proposed review: opens and closes it
export const commentToggle = style({
  display: "flex",
  alignItems: "center",
  gap: theme.spacing.small,
  flex: 1,
  minWidth: 0,
  // Reaches into the quote padding, so the chevron lines up with the comment below it
  marginLeft: `calc(${theme.spacing.small} * -1)`,
  padding: `6px ${theme.spacing.small}`,
  border: "none",
  background: "none",
  textAlign: "left",
  // A row shrinking on press would look like it was moving
  selectors: { "&:active:not(:disabled)": { transform: "none" } },
});

globalStyle(`${commentToggle}:hover:not(:disabled)`, {
  "@media": {
    "(hover: hover) and (pointer: fine)": {
      background: theme.color.background.rowHover,
    },
  },
});

export const chevron = style({
  flexShrink: 0,
  color: theme.color.foreground.subtle,
  transition: `transform 150ms ${theme.ease.out}`,
});

export const chevronOpen = style([chevron, { transform: "rotate(90deg)" }]);

// Further from what comes before than from its own content, so its heading reads as part of it
export const section = style({
  display: "flex",
  flexDirection: "column",
  gap: theme.spacing.small,
  marginTop: theme.spacing.small,
});

// Threads and comments are tall: wider apart than the lines inside each
export const entries = style({
  display: "flex",
  flexDirection: "column",
  gap: theme.spacing.medium,
  selectors: { "&:empty": { display: "none" } },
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
  "@container": {
    // Room for a 400px panel in the margin on each side of the page column
    [`${detailContainer} (min-width: ${contentWidth + 800}px)`]: {
      position: "absolute",
      top: 0,
      left: `calc(100% + ${theme.spacing.large})`,
      // Fills the margin right of the thread, which is centered in the pane
      width: `calc(50cqw - 50% - ${theme.spacing.large} * 2)`,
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

// A comment in the PR conversation with its discussion, set apart from the one before like comments in a thread
export const conversationComment = style({
  selectors: { "& + &": { borderTop: theme.border.subtle } },
});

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
