import { globalStyle, style } from "@vanilla-extract/css";
import { theme } from "../theme.css";

export const markdown = style({
  lineHeight: 1.55,
  fontSize: 15,
  overflowWrap: "anywhere",
});

globalStyle(`${markdown} > :first-child`, { marginTop: 0 });
globalStyle(`${markdown} > :last-child`, { marginBottom: 0 });
globalStyle(
  `${markdown} p, ${markdown} ul, ${markdown} ol, ${markdown} pre, ${markdown} blockquote, ${markdown} table`,
  {
    margin: `0 0 ${theme.spacing.small}`,
  },
);
globalStyle(`${markdown} h1, ${markdown} h2, ${markdown} h3, ${markdown} h4`, {
  fontSize: 15,
  margin: `${theme.spacing.medium} 0 ${theme.spacing.tiny}`,
});
globalStyle(`${markdown} h1, ${markdown} h2`, { fontSize: 16 });
globalStyle(`${markdown} ul, ${markdown} ol`, { paddingLeft: 22 });
globalStyle(`${markdown} li + li`, { marginTop: 2 });
globalStyle(`${markdown} code`, {
  fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
  fontSize: "0.88em",
  background: theme.color.background.track,
  borderRadius: 4,
  padding: "1px 4px",
});
globalStyle(`${markdown} pre`, {
  background: theme.color.background.track,
  borderRadius: 6,
  padding: theme.spacing.small,
  overflowX: "auto",
});
globalStyle(`${markdown} pre code`, { background: "none", padding: 0 });
globalStyle(`${markdown} img`, { maxWidth: "100%" });
globalStyle(`${markdown} blockquote`, {
  borderLeft: `3px solid ${theme.color.background.track}`,
  paddingLeft: 12,
  color: theme.color.foreground.subtle,
});
globalStyle(`${markdown} table`, { borderCollapse: "collapse", fontSize: 14 });
globalStyle(`${markdown} th, ${markdown} td`, {
  border: theme.border.subtle,
  padding: "4px 8px",
  textAlign: "left",
});
