import {
  createContainer,
  globalStyle,
  keyframes,
  style,
} from "@vanilla-extract/css";
import { contentWidth } from "../App.css";
import { theme } from "../theme.css";

const pointer = "(hover: hover) and (pointer: fine)";
// Too narrow for the list beside the item: one pane at a time
const onePane = "screen and (max-width: 960px)";
const titleHeight = "20px";

const listContainer = createContainer();
export const detailContainer = createContainer();

export const workspace = style({
  display: "grid",
  gridTemplateColumns: "minmax(340px, 420px) minmax(0, 1fr)",
  height: "100%",
  "@media": { [onePane]: { gridTemplateColumns: "minmax(0, 1fr)" } },
});

export const listPane = style({
  // The rows' offsetParent, for the list's animations
  position: "relative",
  overflowY: "auto",
  overscrollBehavior: "contain",
  padding: `0 ${theme.spacing.medium} ${theme.spacing.large}`,
  background: theme.color.background.card,
  borderRight: theme.border.subtle,
  containerName: listContainer,
  containerType: "inline-size",
});

export const detailPane = style({
  overflowY: "auto",
  overscrollBehavior: "contain",
  containerName: detailContainer,
  containerType: "inline-size",
});

globalStyle(`${workspace}[data-selected="true"] > ${listPane}`, {
  "@media": { [onePane]: { display: "none" } },
});

globalStyle(`${workspace}[data-selected="false"] > ${detailPane}`, {
  "@media": { [onePane]: { display: "none" } },
});

export const detailColumn = style({
  maxWidth: contentWidth,
  margin: "0 auto",
  padding: theme.spacing.large,
  "@media": {
    "screen and (max-width: 600px)": { padding: theme.spacing.medium },
  },
});

export const listHeader = style({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: theme.spacing.small,
  padding: `${theme.spacing.medium} 0 ${theme.spacing.small}`,
});

globalStyle(`${listHeader} h1`, { fontSize: 20 });

globalStyle(`${listHeader} button, ${listHeader} label`, {
  font: "inherit",
  fontSize: 13,
});

export const add = style({
  display: "flex",
  gap: theme.spacing.small,
  marginBottom: theme.spacing.small,
});

globalStyle(`${add} input, ${add} button`, { font: "inherit", fontSize: 13 });

export const addInput = style({ flex: 1, minWidth: 0 });

export const repositoryInput = style({ flex: "0 1 45%", minWidth: 0 });

// Further from the section above than from its own rows, so each heading reads as part of its list
export const section = style({
  display: "flex",
  flexDirection: "column",
  gap: theme.spacing.tiny,
  marginTop: theme.spacing.medium,
});

// Stays at the top while its rows scroll under it
export const sectionHeader = style({
  position: "sticky",
  top: 0,
  zIndex: 2,
  display: "flex",
  alignItems: "baseline",
  gap: theme.spacing.small,
  margin: `0 calc(${theme.spacing.medium} * -1)`,
  padding: `${theme.spacing.small} ${theme.spacing.medium} ${theme.spacing.tiny}`,
  background: theme.color.background.card,
  fontSize: 13,
  fontWeight: 600,
});

export const filterLabel = style({
  display: "none",
  "@container": {
    [`${listContainer} (min-width: 560px)`]: { display: "inline" },
  },
});

// As tall as the kind filter beside it
export const filterSelect = style({
  font: "inherit",
  fontSize: 13,
  padding: "4px 8px",
});

// Rows reach into the pane's padding, so their background frames the content aligned with the headings
export const list = style({
  display: "flex",
  flexDirection: "column",
  margin: `0 calc(${theme.spacing.small} * -1)`,
});

export const row = style({
  position: "relative",
  display: "grid",
  gridTemplateColumns: "auto minmax(0, 1fr) auto",
  alignItems: "start",
  columnGap: 10,
  padding: theme.spacing.small,
  borderRadius: 8,
  // Clear of the sticky section header when scrolled into view
  scrollMarginTop: 40,
  "@media": {
    [pointer]: {
      selectors: {
        "&:hover": { background: theme.color.background.rowHover },
      },
    },
  },
});

export const selectedRow = style([
  row,
  {
    background: theme.color.background.hover,
    "@media": {
      [pointer]: {
        selectors: {
          "&:hover": { background: theme.color.background.hover },
        },
      },
    },
  },
]);

const fade = keyframes({
  from: {
    boxShadow: `inset 0 0 0 100vmax ${theme.color.background.highlight}`,
  },
});

// Over the row's background, so it fades out the same over a selected row
export const flash = style({ animation: `${fade} 1600ms ${theme.ease.out}` });

export const leading = style({
  display: "flex",
  alignItems: "center",
  gap: theme.spacing.small,
  height: titleHeight,
});

// Holds the place of a missing avatar, so every title starts at the same x
export const avatarSlot = style({ display: "flex", width: 20 });

export const main = style({
  display: "flex",
  flexDirection: "column",
  gap: 2,
  minWidth: 0,
});

// Two lines at most, so a long title doesn't push the row's facts out of line with the others
export const titleLine = style({
  fontSize: 14,
  lineHeight: titleHeight,
  display: "-webkit-box",
  WebkitLineClamp: 2,
  WebkitBoxOrient: "vertical",
  overflow: "hidden",
});

export const title = style({
  fontWeight: 500,
  color: theme.color.foreground.default,
  textDecoration: "none",
});

// The whole row is the link, without wrapping the row's other links in it
globalStyle(`${title}::after`, {
  content: '""',
  position: "absolute",
  inset: 0,
  borderRadius: 8,
});

globalStyle(`${title}:focus-visible`, { outline: "none" });

globalStyle(`${title}:focus-visible::after`, {
  outline: `2px solid ${theme.color.foreground.active}`,
});

const meta = style({
  fontSize: 12,
  lineHeight: "18px",
  color: theme.color.foreground.subtle,
});

// Where the PR is, how big, and who: one line, whatever the row, so the eye finds each in place
export const facts = style([
  meta,
  {
    display: "flex",
    alignItems: "center",
    gap: 10,
    whiteSpace: "nowrap",
    overflow: "hidden",
  },
]);

export const place = style({ flexShrink: 0 });

export const counts = style({
  flexShrink: 0,
  fontVariantNumeric: "tabular-nums",
});

export const people = style({
  display: "inline-flex",
  alignItems: "center",
  gap: 4,
  minWidth: 0,
});

export const faces = style({ display: "inline-flex", gap: 2 });

export const team = style({
  display: "inline-flex",
  alignItems: "center",
  gap: 2,
  overflow: "hidden",
  textOverflow: "ellipsis",
});

export const more = style({ fontVariantNumeric: "tabular-nums" });

// Above the row's link, so the pointer reaches it; a link to the same item itself
export const named = style({
  position: "relative",
  zIndex: 1,
  display: "inline-flex",
  minWidth: 0,
  color: "inherit",
  textDecoration: "none",
});

// Shown and hidden at once: it follows the pointer across a row of faces, where any fade would lag
export const tooltip = style({
  position: "fixed",
  zIndex: 100,
  transform: "translate(-50%, calc(-100% - 6px))",
  // In a portal, out of reach of the app font
  fontFamily: theme.font.main,
  padding: "2px 6px",
  borderRadius: 4,
  background: theme.color.foreground.default,
  color: theme.color.background.card,
  fontSize: 12,
  lineHeight: "16px",
  fontWeight: 500,
  whiteSpace: "nowrap",
  pointerEvents: "none",
});

// What the row is waiting on, in a word each: lighter than the status badge it follows
export const chip = style({
  display: "inline-flex",
  alignItems: "center",
  gap: 4,
  fontSize: 12,
  lineHeight: "18px",
  color: theme.color.foreground.subtle,
  whiteSpace: "nowrap",
});

export const negativeChip = style([
  chip,
  { color: theme.color.foreground.negative },
]);

export const warningChip = style([
  chip,
  { color: theme.color.foreground.warning },
]);

export const positiveChip = style([
  chip,
  { color: theme.color.foreground.positive },
]);

export const proposal = style([
  meta,
  {
    display: "flex",
    alignItems: "center",
    gap: theme.spacing.small,
    whiteSpace: "nowrap",
  },
]);

export const claude = style({
  flexShrink: 0,
  color: theme.color.foreground.active,
});

export const additions = style({
  color: theme.color.foreground.positive,
  fontVariantNumeric: "tabular-nums",
});

export const deletions = style({
  color: theme.color.foreground.negative,
  fontVariantNumeric: "tabular-nums",
});

export const badges = style({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  columnGap: 10,
  rowGap: 4,
  marginTop: 2,
  selectors: { "&:empty": { display: "none" } },
});

export const error = style({
  fontSize: 12,
  color: theme.color.foreground.negative,
  display: "-webkit-box",
  WebkitLineClamp: 2,
  WebkitBoxOrient: "vertical",
  overflow: "hidden",
});

export const time = style({
  fontSize: 12,
  lineHeight: titleHeight,
  color: theme.color.foreground.subtle,
  fontVariantNumeric: "tabular-nums",
  whiteSpace: "nowrap",
});

export const merge = style({
  // Above the row's link, which covers the row
  position: "relative",
  zIndex: 1,
  display: "inline-flex",
  alignItems: "center",
  gap: theme.spacing.tiny,
  fontSize: 12,
  fontWeight: 500,
  padding: "1px 10px",
  border: theme.border.default,
  borderRadius: 6,
  background: theme.color.background.card,
  color: theme.color.foreground.positive,
  textDecoration: "none",
  transition: `transform 160ms ${theme.ease.out}`,
  selectors: { "&:active": { transform: "scale(0.97)" } },
  "@media": {
    [pointer]: {
      selectors: {
        "&:hover": { background: theme.color.background.hover },
      },
    },
  },
});

export const nothingSelected = style({
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  gap: theme.spacing.large,
  paddingTop: "20vh",
  color: theme.color.foreground.subtle,
});

export const shortcuts = style({
  display: "grid",
  gridTemplateColumns: "auto auto",
  columnGap: theme.spacing.medium,
  rowGap: theme.spacing.small,
  alignItems: "center",
  margin: 0,
  fontSize: 13,
});

globalStyle(`${shortcuts} dt`, { justifySelf: "end" });

globalStyle(`${shortcuts} dd`, { margin: 0 });
