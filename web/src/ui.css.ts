import { globalStyle, keyframes, style } from "@vanilla-extract/css";
import { theme } from "./theme.css";

export const page = style({
  display: "flex",
  flexDirection: "column",
  gap: theme.spacing.large,
});

export const header = style({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: theme.spacing.medium,
  flexWrap: "wrap",
});

export const card = style({
  background: theme.color.background.card,
  border: theme.border.subtle,
  borderRadius: 10,
  padding: theme.spacing.medium,
  display: "flex",
  flexDirection: "column",
  gap: theme.spacing.medium,
});

export const row = style({
  display: "flex",
  alignItems: "center",
  gap: theme.spacing.small,
  flexWrap: "wrap",
});

export const spread = style([
  row,
  { justifyContent: "space-between", flexWrap: "nowrap" },
]);

export const grow = style({ flex: 1, minWidth: 0 });

// Text classes carry no margin, also on a paragraph: the layout around them sets the spacing
export const subtle = style({
  margin: 0,
  color: theme.color.foreground.subtle,
  fontSize: 14,
});

export const notice = style({
  background: theme.color.background.warning,
  borderRadius: 8,
  padding: theme.spacing.medium,
});

export const error = style({
  margin: 0,
  color: theme.color.foreground.negative,
});

export const quote = style({
  borderLeft: `3px solid ${theme.color.background.track}`,
  paddingLeft: 12,
});

globalStyle("a", { color: theme.color.foreground.active });

globalStyle(`${card} button, ${header} button, ${card} input, ${card} select`, {
  font: "inherit",
  fontSize: 14,
});

globalStyle("button", {
  cursor: "pointer",
  border: theme.border.default,
  background: theme.color.background.card,
  color: theme.color.foreground.default,
  borderRadius: 6,
  padding: `6px 12px`,
  transition: `transform 160ms ${theme.ease.out}`,
});

// Touch screens fire hover on tap and leave it stuck
globalStyle("button:hover:not(:disabled)", {
  "@media": {
    "(hover: hover) and (pointer: fine)": {
      background: theme.color.background.hover,
    },
  },
});

globalStyle("button:active:not(:disabled)", { transform: "scale(0.97)" });

globalStyle(":focus-visible", {
  outline: `2px solid ${theme.color.foreground.active}`,
  outlineOffset: 1,
});

globalStyle("button:disabled", { opacity: 0.5, cursor: "default" });

globalStyle("input, select", {
  border: theme.border.default,
  borderRadius: 6,
  padding: "6px 8px",
  background: theme.color.background.card,
  color: theme.color.foreground.default,
});
export const footer = style({
  display: "flex",
  gap: theme.spacing.medium,
  justifyContent: "center",
  flexWrap: "wrap",
  fontSize: 13,
  color: theme.color.foreground.subtle,
  paddingTop: theme.spacing.medium,
});

globalStyle(`${footer} a, ${footer} button`, {
  color: theme.color.foreground.subtle,
  background: "none",
  border: "none",
  padding: 0,
  font: "inherit",
  textDecoration: "underline",
});

export const badge = style({
  display: "inline-flex",
  alignItems: "center",
  gap: 4,
  fontSize: 12,
  fontWeight: 600,
  padding: "2px 8px",
  borderRadius: 999,
  background: theme.color.background.track,
  color: theme.color.foreground.subtle,
  whiteSpace: "nowrap",
});

export const warningBadge = style([
  badge,
  {
    background: theme.color.background.warning,
    color: theme.color.foreground.warning,
  },
]);

export const primary = style({});

globalStyle(`button${primary}`, {
  background: theme.color.foreground.active,
  borderColor: theme.color.foreground.active,
  color: theme.color.foreground.inverted,
});

globalStyle(`button${primary}:hover:not(:disabled)`, {
  background: theme.color.background.activeHover,
  borderColor: theme.color.background.activeHover,
});

export const stack = style({
  display: "flex",
  flexDirection: "column",
  gap: theme.spacing.small,
});

export const prose = style({
  whiteSpace: "pre-wrap",
  lineHeight: 1.5,
  margin: 0,
});

export const textarea = style({
  width: "100%",
  boxSizing: "border-box",
  minHeight: 80,
  font: "inherit",
  fontSize: 14,
  border: theme.border.default,
  borderRadius: 6,
  padding: "6px 8px",
  resize: "vertical",
  background: theme.color.background.card,
  color: theme.color.foreground.default,
});

export const field = style({
  display: "flex",
  flexDirection: "column",
  gap: 4,
  fontSize: 14,
});

export const mono = style({
  fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
  fontSize: 13,
});

globalStyle(`${card} textarea`, { font: "inherit", fontSize: 14 });

// Buttons that pick one of a few options: the picked one is raised, instead of being disabled
export const segmented = style({
  display: "inline-flex",
  flexWrap: "wrap",
  gap: 2,
  padding: 2,
  borderRadius: 8,
  background: theme.color.background.track,
});

globalStyle(`${segmented} > button`, {
  display: "inline-flex",
  alignItems: "center",
  gap: 6,
  border: "none",
  background: "transparent",
  color: theme.color.foreground.subtle,
  padding: "4px 10px",
  fontSize: 13,
});

globalStyle(
  `${segmented} > button:not([aria-pressed="true"]):hover:not(:disabled)`,
  {
    "@media": {
      "(hover: hover) and (pointer: fine)": {
        background: "transparent",
        color: theme.color.foreground.default,
      },
    },
  },
);

globalStyle(
  `${segmented} > button[aria-pressed="true"], ${segmented} > button[aria-pressed="true"]:hover`,
  {
    background: theme.color.background.card,
    color: theme.color.foreground.default,
    boxShadow: theme.shadow.raised,
  },
);

export const count = style({
  color: theme.color.foreground.subtle,
  fontVariantNumeric: "tabular-nums",
});

const rotate = keyframes({ to: { transform: "rotate(360deg)" } });

export const spin = style({ animation: `${rotate} 800ms linear infinite` });

export const kbd = style({
  display: "inline-block",
  minWidth: 12,
  padding: "0 6px",
  border: theme.border.default,
  borderBottomWidth: 2,
  borderRadius: 4,
  background: theme.color.background.card,
  color: theme.color.foreground.default,
  fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
  fontSize: 12,
  lineHeight: "18px",
  textAlign: "center",
});

globalStyle(`${kbd} + ${kbd}`, { marginLeft: theme.spacing.tiny });
