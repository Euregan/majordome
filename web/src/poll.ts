import { useEffect } from "react";

/** Refetches while the page is visible: runs and polls happen in the background */
export const usePoll = (refetch: () => unknown, ms = 4000) => {
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") refetch();
    }, ms);
    return () => clearInterval(timer);
  }, [refetch, ms]);
};
