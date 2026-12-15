import { useEffect, useRef } from "react";

const typing = (target: EventTarget | null): target is HTMLElement =>
  target instanceof HTMLElement &&
  (target.isContentEditable ||
    target.closest(
      'textarea, select, input:not([type="checkbox"]):not([type="radio"])',
    ) !== null);

/**
 * Single-key shortcuts, by `event.key`. They're off while typing, where Escape
 * leaves the field instead, so the shortcuts work again.
 */
export const useShortcuts = (handlers: Partial<Record<string, () => void>>) => {
  const latest = useRef(handlers);
  useEffect(() => {
    latest.current = handlers;
  });
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // A held key repeats: it would answer a "press again" prompt by itself
      if (event.metaKey || event.ctrlKey || event.altKey || event.repeat)
        return;
      if (typing(event.target)) {
        if (event.key === "Escape") event.target.blur();
        return;
      }
      const handler = latest.current[event.key];
      if (!handler) return;
      event.preventDefault();
      handler();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
};
