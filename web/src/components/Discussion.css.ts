import { style } from "@vanilla-extract/css";
import { theme } from "../theme.css";

export const discussion = style({
  display: "flex",
  flexDirection: "column",
  gap: theme.spacing.small,
  padding: theme.spacing.medium,
  // Set apart from what comes before it in a thread; on its own, its container frames it
  selectors: { "* + &": { borderTop: theme.border.subtle } },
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
