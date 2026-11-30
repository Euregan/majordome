import { useEffect, useState } from "react";
import { create } from "zustand";
import { darkScheme, darkTheme, lightScheme, lightTheme } from "./theme.css";

export type ColorMode = "system" | "light" | "dark";

const KEY = "majordome.colorMode";

const stored = (): ColorMode => {
  try {
    const value = localStorage.getItem(KEY);
    return value === "light" || value === "dark" ? value : "system";
  } catch {
    return "system";
  }
};

export const useColorModeSetting = create<{ mode: ColorMode; setMode: (mode: ColorMode) => void }>((set) => ({
  mode: stored(),
  setMode: (mode) => {
    try {
      localStorage.setItem(KEY, mode);
    } catch {
      // Private mode: the choice lasts for this tab only
    }
    set({ mode });
  },
}));

const query = () => window.matchMedia("(prefers-color-scheme: dark)");

/** The mode actually shown: the user's choice, or the system's */
export const useResolvedColorMode = (): "light" | "dark" => {
  const mode = useColorModeSetting((s) => s.mode);
  const [systemDark, setSystemDark] = useState(() => query().matches);
  useEffect(() => {
    const media = query();
    const update = () => setSystemDark(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  return mode === "system" ? (systemDark ? "dark" : "light") : mode;
};

/** Puts the theme class on <body>, so the page background follows too */
export const useApplyColorMode = () => {
  const resolved = useResolvedColorMode();
  useEffect(() => {
    document.body.className = resolved === "dark" ? `${darkTheme} ${darkScheme}` : `${lightTheme} ${lightScheme}`;
  }, [resolved]);
};
