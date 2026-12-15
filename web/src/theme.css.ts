import { createTheme, style } from "@vanilla-extract/css";

// Also for animations started from script, which can't read CSS variables
export const easing = {
  out: "cubic-bezier(0.23, 1, 0.32, 1)",
  inOut: "cubic-bezier(0.77, 0, 0.175, 1)",
};

const shared = {
  font: {
    main: "system-ui, sans-serif",
  },
  spacing: {
    tiny: "4px",
    small: "8px",
    medium: "16px",
    large: "24px",
  },
  ease: easing,
};

export const [lightTheme, theme] = createTheme({
  ...shared,
  color: {
    foreground: {
      default: "#33415C",
      subtle: "#667185",
      active: "#0D54D1",
      positive: "#14804A",
      negative: "#C4320A",
      warning: "#8A6A00",
      inverted: "#FFFFFF",
    },
    background: {
      page: "#F7F8FA",
      card: "#FFFFFF",
      hover: "#E7EEFA",
      track: "#EDEFF2",
      warning: "#FFF4E5",
      activeHover: "#0A45AD",
      rowHover: "#F3F5F8",
      highlight: "#DDF3E6",
    },
  },
  border: {
    default: "1px solid #CCD0D6",
    subtle: "1px solid #E4E7EC",
  },
  shadow: {
    raised: "0 1px 2px rgba(16, 24, 40, 0.1), 0 0 0 1px rgba(16, 24, 40, 0.04)",
    floating:
      "0 8px 24px rgba(16, 24, 40, 0.12), 0 2px 6px rgba(16, 24, 40, 0.06)",
  },
});

export const darkTheme = createTheme(theme, {
  ...shared,
  color: {
    foreground: {
      default: "#D5DAE3",
      subtle: "#8C95A6",
      active: "#6EA0FF",
      positive: "#4CC38A",
      negative: "#FF7A59",
      warning: "#E3B341",
      inverted: "#0E1116",
    },
    background: {
      page: "#0E1116",
      card: "#161B22",
      hover: "#1F2A3C",
      track: "#222933",
      warning: "#2E2410",
      activeHover: "#8DB4FF",
      rowHover: "#1B222C",
      highlight: "#173524",
    },
  },
  border: {
    default: "1px solid #3A4250",
    subtle: "1px solid #262D38",
  },
  shadow: {
    raised: "0 1px 2px rgba(0, 0, 0, 0.5), 0 0 0 1px rgba(255, 255, 255, 0.06)",
    floating: "0 8px 24px rgba(0, 0, 0, 0.5), 0 2px 6px rgba(0, 0, 0, 0.4)",
  },
});

// Native controls (scrollbars, checkboxes, date pickers) follow the theme
export const lightScheme = style({ colorScheme: "light" });
export const darkScheme = style({ colorScheme: "dark" });
