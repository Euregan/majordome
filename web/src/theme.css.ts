import { createTheme, style } from "@vanilla-extract/css";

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
    },
  },
  border: {
    default: "1px solid #CCD0D6",
    subtle: "1px solid #E4E7EC",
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
    },
  },
  border: {
    default: "1px solid #3A4250",
    subtle: "1px solid #262D38",
  },
});

// Native controls (scrollbars, checkboxes, date pickers) follow the theme
export const lightScheme = style({ colorScheme: "light" });
export const darkScheme = style({ colorScheme: "dark" });
