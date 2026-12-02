import { afterEach, describe, expect, it, vi } from "vitest";
import { canceledPullUrls } from "../linear/client";

const setup = (links: Array<{ url: string; state: string }>) =>
  vi.stubGlobal("fetch", async () =>
    Response.json({
      data: {
        attachments: {
          nodes: links.map(({ url, state }) => ({
            url,
            issue: { state: { type: state } },
          })),
        },
      },
    }),
  );

afterEach(() => vi.unstubAllGlobals());

describe("canceledPullUrls", () => {
  it("only counts PRs whose linked issues were all canceled", async () => {
    setup([
      { url: "pull/1", state: "canceled" },
      { url: "pull/2", state: "canceled" },
      { url: "pull/2", state: "started" },
      { url: "pull/3", state: "completed" },
    ]);
    expect(
      await canceledPullUrls("key", ["pull/1", "pull/2", "pull/3", "pull/4"]),
    ).toEqual(new Set(["pull/1"]));
  });
});
