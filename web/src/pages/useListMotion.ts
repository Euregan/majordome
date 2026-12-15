import { useLayoutEffect, useRef, type RefObject } from "react";
import { easing } from "../theme.css";
import { flash } from "./Inbox.css";

/**
 * Shows what the server changed in the list: rows slide from where they were,
 * new rows fade in, and a row that just became ready for review flashes.
 * Changes the user makes, like filtering, don't animate.
 * Rows are the `[data-row]` elements, and `container` their offsetParent.
 */
export const useListMotion = (
  container: RefObject<HTMLElement | null>,
  items: ReadonlyArray<{ id: string; status: string }> | null | undefined,
) => {
  const seen = useRef<Map<string, { top: number; ready: boolean }>>(null);
  const lastItems = useRef(items);

  useLayoutEffect(() => {
    const root = container.current;
    if (!root || !items) return;
    const fromServer = items !== lastItems.current;
    lastItems.current = items;

    const ready = new Set(
      items.filter((item) => item.status === "READY").map((item) => item.id),
    );
    const rows = [...root.querySelectorAll<HTMLElement>("[data-row]")];
    const previous = seen.current;
    // offsetTop leaves out scrolling and running transforms: where the row is laid out
    seen.current = new Map(
      rows.map((row) => {
        const id = row.dataset.row ?? "";
        return [id, { top: row.offsetTop, ready: ready.has(id) }];
      }),
    );
    if (!previous || !fromServer) return;

    const reduceMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    for (const row of rows) {
      const id = row.dataset.row ?? "";
      const before = previous.get(id);
      if (!before) {
        row.animate([{ opacity: 0 }, { opacity: 1 }], {
          duration: 200,
          easing: easing.out,
        });
        continue;
      }
      const offset = before.top - row.offsetTop;
      if (offset !== 0 && !reduceMotion) {
        row.animate(
          [{ transform: `translateY(${offset}px)` }, { transform: "none" }],
          { duration: 300, easing: easing.inOut },
        );
      }
      if (ready.has(id) && !before.ready) {
        row.classList.add(flash);
        row.addEventListener(
          "animationend",
          () => row.classList.remove(flash),
          { once: true },
        );
      }
    }
  });
};
