import { globalStyle, keyframes, style } from "@vanilla-extract/css";
import { theme } from "./theme.css";

export const contentWidth = 1100;

const narrow = "screen and (max-width: 600px)";

// The page itself never scrolls: its content does, so the inbox can scroll its two panes apart
export const app = style({
  fontFamily: theme.font.main,
  color: theme.color.foreground.default,
  height: "100dvh",
  display: "flex",
  flexDirection: "column",
});

export const nav = style({
  display: "flex",
  alignItems: "center",
  gap: theme.spacing.tiny,
  flexWrap: "wrap",
  padding: `${theme.spacing.small} ${theme.spacing.medium}`,
  background: theme.color.background.card,
  borderBottom: theme.border.subtle,
});

export const content = style({ flex: 1, minHeight: 0, overflowY: "auto" });

export const column = style({
  maxWidth: contentWidth,
  margin: "0 auto",
  padding: theme.spacing.large,
  "@media": { [narrow]: { padding: theme.spacing.medium } },
});

export const brand = style({
  fontWeight: 700,
  display: "flex",
  alignItems: "center",
  gap: theme.spacing.small,
  color: "inherit",
  textDecoration: "none",
});

// Pushes the links to the right, even with nothing to sum up
export const summary = style({
  display: "flex",
  flexWrap: "wrap",
  gap: 2,
  marginLeft: theme.spacing.small,
  marginRight: "auto",
});

export const summaryButton = style({
  display: "flex",
  alignItems: "center",
  gap: theme.spacing.tiny,
  padding: `${theme.spacing.tiny} ${theme.spacing.small}`,
  border: "none",
  background: "none",
  color: theme.color.foreground.subtle,
  font: "inherit",
  fontSize: 13,
  fontVariantNumeric: "tabular-nums",
});

export const link = style({
  color: theme.color.foreground.subtle,
  textDecoration: "none",
  padding: "6px 10px",
  borderRadius: 6,
  display: "flex",
  alignItems: "center",
  gap: 6,
  ":hover": { background: theme.color.background.hover },
});

// The icons are enough on a phone, where the labels would push the nav onto two lines
export const linkLabel = style({
  "@media": { [narrow]: { display: "none" } },
});

const appear = keyframes({ from: { opacity: 0, transform: "scale(0.9)" } });
const fade = keyframes({ from: { opacity: 0 } });

export const pending = style({
  minWidth: 16,
  boxSizing: "border-box",
  padding: `0 ${theme.spacing.tiny}`,
  borderRadius: 999,
  background: theme.color.foreground.active,
  color: theme.color.foreground.inverted,
  fontSize: 11,
  fontWeight: 600,
  lineHeight: "16px",
  textAlign: "center",
  fontVariantNumeric: "tabular-nums",
  // Rules are proposed during runs, while the user is elsewhere: the entrance says there are new ones
  animation: `${appear} 200ms ${theme.ease.out}`,
  "@media": {
    "(prefers-reduced-motion: reduce)": { animation: `${fade} 200ms ease` },
  },
});

export const activeLink = style([
  link,
  {
    color: theme.color.foreground.active,
    background: theme.color.background.hover,
  },
]);

globalStyle("body", {
  margin: 0,
  background: theme.color.background.page,
  WebkitFontSmoothing: "antialiased",
});
globalStyle("h1, h2, h3, h4, h5, h6", { margin: 0 });
globalStyle("h1", { fontSize: 24 });
globalStyle("h2", { fontSize: 17 });
