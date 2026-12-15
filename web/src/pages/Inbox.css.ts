import { globalStyle, style } from "@vanilla-extract/css";
import { theme } from "../theme.css";
import { card } from "../ui.css";

const narrow = "screen and (max-width: 600px)";
const pointer = "(hover: hover) and (pointer: fine)";
const titleHeight = "22px";

export const add = style({
  display: "flex",
  flexWrap: "wrap",
  gap: theme.spacing.small,
});

globalStyle(`${add} input, ${add} button`, { font: "inherit", fontSize: 14 });

export const addInput = style({ flex: "1 1 240px", minWidth: 0 });

export const repositoryInput = style({ flex: "0 1 240px", minWidth: 0 });

export const filterSelect = style({});

// As tall as the kind filter beside it
globalStyle(`${card} ${filterSelect}`, { fontSize: 13, padding: "4px 8px" });

export const sectionHeader = style({
  display: "flex",
  alignItems: "baseline",
  gap: theme.spacing.small,
});

// Rows reach into the card's padding, so their hover background frames the content aligned with the heading
export const list = style({
  display: "flex",
  flexDirection: "column",
  margin: `calc(${theme.spacing.small} * -1)`,
});

export const row = style({
  position: "relative",
  display: "grid",
  gridTemplateColumns: "auto minmax(0, 1fr) auto",
  alignItems: "start",
  columnGap: 12,
  padding: theme.spacing.small,
  borderRadius: 8,
  "@media": {
    [pointer]: {
      selectors: {
        "&:hover": { background: theme.color.background.rowHover },
      },
    },
    [narrow]: { gridTemplateColumns: "auto minmax(0, 1fr)" },
  },
});

export const leading = style({
  display: "flex",
  alignItems: "center",
  gap: theme.spacing.small,
  height: titleHeight,
});

// Holds the place of a missing avatar, so every title starts at the same x
export const avatarSlot = style({ display: "flex", width: 20 });

export const titleLine = style({ fontSize: 15, lineHeight: titleHeight });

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

export const newActivity = style({ marginLeft: theme.spacing.small });

export const meta = style({
  fontSize: 13,
  lineHeight: "20px",
  color: theme.color.foreground.subtle,
});

export const error = style({
  fontSize: 13,
  color: theme.color.foreground.negative,
  display: "-webkit-box",
  WebkitLineClamp: 2,
  WebkitBoxOrient: "vertical",
  overflow: "hidden",
});

export const trailing = style({
  display: "flex",
  alignItems: "center",
  gap: 12,
  height: titleHeight,
  "@media": {
    [narrow]: { gridColumn: 2, height: "auto", marginTop: theme.spacing.tiny },
  },
});

// Wide enough for "59 min ago", so the badges beside it line up from row to row
export const time = style({
  fontSize: 13,
  color: theme.color.foreground.subtle,
  fontVariantNumeric: "tabular-nums",
  whiteSpace: "nowrap",
  minWidth: "5.5em",
  textAlign: "right",
  "@media": { [narrow]: { minWidth: 0 } },
});

export const merge = style({
  // Above the row's link, which covers the row
  position: "relative",
  zIndex: 1,
  display: "inline-flex",
  alignItems: "center",
  gap: theme.spacing.tiny,
  fontSize: 13,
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
