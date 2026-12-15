import { keyframes, style } from "@vanilla-extract/css";
import { theme } from "../theme.css";

const rise = keyframes({ from: { opacity: 0, transform: "translateY(4px)" } });
const fade = keyframes({ from: { opacity: 0 } });

export const proposal = style({
  display: "flex",
  flexDirection: "column",
  gap: theme.spacing.small,
  padding: theme.spacing.medium,
  border: theme.border.subtle,
  borderRadius: 8,
  background: theme.color.background.page,
  // It arrives on its own, some time after the feedback that led to it: the entrance says it is new
  animation: `${rise} 200ms ${theme.ease.out}`,
  "@media": {
    "(prefers-reduced-motion: reduce)": { animation: `${fade} 200ms ease` },
  },
});

export const current = style({
  color: theme.color.foreground.subtle,
  borderLeft: `3px solid ${theme.color.background.track}`,
  paddingLeft: 12,
});

export const label = style({
  fontSize: 12,
  fontWeight: 600,
  color: theme.color.foreground.subtle,
});

export const chip = style({
  display: "inline-flex",
  alignItems: "center",
  gap: 4,
  fontSize: 12,
  fontWeight: 600,
  padding: "2px 8px",
  border: "none",
  borderRadius: 999,
  background: theme.color.background.track,
  color: theme.color.foreground.subtle,
  selectors: {
    '&[aria-expanded="true"]': { color: theme.color.foreground.active },
  },
});
