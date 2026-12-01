import { createHash } from "node:crypto";

// Bumped whenever what goes into a fingerprint changes: comparing fingerprints across
// formats would look like new activity on every item
const FORMAT = "v2";

/** A hash of what needs doing on an item, to notice when that changes */
export const fingerprint = (value: unknown) =>
  `${FORMAT}:${createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16)}`;

const format = (value: string) => value.split(":")[0];

/** Whether something changed: a fingerprint in an older format says nothing either way */
export const changedSince = (previous: string | null, current: string) =>
  previous === null ||
  (format(previous) === format(current) && previous !== current);
