import { globalStyle, style } from "@vanilla-extract/css";
import { theme } from "../theme.css";

export const section = style({
  display: "flex",
  flexDirection: "column",
  gap: theme.spacing.medium,
  marginTop: theme.spacing.small,
});

export const thread = style({
  border: theme.border.subtle,
  borderRadius: 8,
  overflow: "hidden",
});

export const threadHeader = style({
  padding: `${theme.spacing.small} ${theme.spacing.medium}`,
  background: theme.color.background.page,
  borderBottom: theme.border.subtle,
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
