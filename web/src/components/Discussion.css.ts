import { style } from "@vanilla-extract/css";
import { theme } from "../theme.css";

export const discussion = style({
  display: "flex",
  flexDirection: "column",
  gap: theme.spacing.small,
  padding: theme.spacing.medium,
  borderTop: theme.border.subtle,
});

export const message = style({
  display: "flex",
  flexDirection: "column",
  gap: theme.spacing.tiny,
});

export const yours = style([
  message,
  {
    padding: theme.spacing.small,
    borderRadius: 8,
    background: theme.color.background.page,
  },
]);

export const author = style({
  fontSize: 12,
  fontWeight: 600,
  color: theme.color.foreground.subtle,
});
