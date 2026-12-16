import { setTimeout as sleep } from "node:timers/promises";
import { describe, expect, it } from "vitest";
import {
  guidelineProposalsChanged,
  itemChanged,
  itemPageChanged,
  live,
} from "../live";

const setup = (fingerprint?: () => Promise<string>) => {
  let loads = 0;
  const stream = live(
    async () => ++loads,
    (change) =>
      change.on === "item" &&
      (change.itemId === "followed" || change.itemId === null),
    fingerprint,
  );
  return { stream, loads: () => loads };
};

const settlesWithin = (promise: Promise<unknown>, ms: number) =>
  Promise.race([promise.then(() => true), sleep(ms).then(() => false)]);

describe("live", () => {
  it("sends the current value right away", async () => {
    const { stream } = setup();
    expect(await stream.next()).toEqual({ done: false, value: 1 });
    await stream.return?.();
  });

  it("sends it again once for a burst of changes it follows", async () => {
    const { stream, loads } = setup();
    await stream.next();
    const next = stream.next();
    itemChanged("followed");
    itemPageChanged("followed");
    itemChanged(null);
    expect(await next).toEqual({ done: false, value: 2 });
    expect(loads()).toBe(2);
    await stream.return?.();
  });

  it("ignores changes to other items and to the proposed rules", async () => {
    const { stream } = setup();
    await stream.next();
    const next = stream.next();
    itemChanged("other");
    itemPageChanged("other");
    guidelineProposalsChanged();
    expect(await settlesWithin(next, 500)).toBe(false);
    itemChanged("followed");
    expect(await next).toEqual({ done: false, value: 2 });
    await stream.return?.();
  });

  it("ends right away when returned while waiting for a change", async () => {
    const { stream, loads } = setup();
    await stream.next();
    const next = stream.next();
    await stream.return?.();
    expect(await settlesWithin(next, 50)).toBe(true);
    expect(await next).toEqual({ done: true, value: undefined });
    itemChanged("followed");
    await sleep(500);
    expect(loads()).toBe(1);
  });

  it("sends it again when the fingerprint of what's outside the database changes", async () => {
    let worktree = "before";
    const { stream } = setup(async () => worktree);
    await stream.next();
    const next = stream.next();
    worktree = "after";
    expect(await next).toEqual({ done: false, value: 2 });
    await stream.return?.();
  }, 10_000);
});
