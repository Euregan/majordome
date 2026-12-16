import { EventEmitter } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";

/**
 * A write to a work item, or only to what its page shows (its runs, its worktree), with
 * `itemId` null when the write may have touched any item; or a write to the proposed rules.
 */
type Change =
  | { on: "item"; itemId: string | null; listed: boolean }
  | { on: "guidelineProposals" };

// Every write goes through this process, so an in-process emitter reaches every subscription
const changes = new EventEmitter().setMaxListeners(0);

// Long enough for the writes of one step, like a run's result then its item's status, to make one update
const SETTLE_MS = 200;
const FINGERPRINT_MS = 3000;

export const itemChanged = (itemId: string | null) =>
  changes.emit("change", { on: "item", itemId, listed: true } satisfies Change);

export const itemPageChanged = (itemId: string | null) =>
  changes.emit("change", {
    on: "item",
    itemId,
    listed: false,
  } satisfies Change);

export const guidelineProposalsChanged = () =>
  changes.emit("change", { on: "guidelineProposals" } satisfies Change);

/**
 * Streams `load()`: now, then again after the changes `follows` accepts. `fingerprint`
 * is polled for what changes outside the database, like the user editing a worktree.
 */
export const live = <T>(
  load: () => Promise<T>,
  follows: (change: Change) => boolean,
  fingerprint?: () => Promise<string>,
): AsyncIterableIterator<T> => {
  const abort = new AbortController();
  let changed = false;
  let wake = () => {};
  const mark = () => {
    changed = true;
    wake();
  };
  const listener = (change: Change) => {
    if (follows(change)) mark();
  };
  changes.on("change", listener);
  abort.signal.addEventListener("abort", () => {
    changes.off("change", listener);
    wake();
  });

  if (fingerprint) {
    void (async () => {
      let last = await fingerprint().catch(() => null);
      while (!abort.signal.aborted) {
        await sleep(FINGERPRINT_MS, undefined, { signal: abort.signal }).catch(
          () => undefined,
        );
        if (abort.signal.aborted) return;
        const current = await fingerprint().catch(() => last);
        if (current !== last) mark();
        last = current;
      }
    })();
  }

  const stream = async function* () {
    yield await load();
    while (true) {
      await new Promise<void>((resolve) => {
        if (changed || abort.signal.aborted) resolve();
        else wake = resolve;
      });
      await sleep(SETTLE_MS, undefined, { signal: abort.signal }).catch(
        () => undefined,
      );
      if (abort.signal.aborted) return;
      changed = false;
      yield await load();
    }
  };
  const generator = stream();

  // An async generator only sees return() once it yields again: aborting ends its wait right away
  return {
    [Symbol.asyncIterator]() {
      return this;
    },
    next: () => generator.next(),
    return: () => {
      abort.abort();
      return generator.return(undefined);
    },
  };
};
