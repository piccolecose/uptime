import { describe, expect, it } from "vitest";
import { renderPage } from "../src/page.ts";
import type { Status } from "../src/status.ts";

const status = (over: Partial<Status> = {}): Status => ({
  title: "Status",
  version: "0.0.0",
  generatedAt: 1_800_000_000,
  windowDays: 90,
  overall: "up",
  monitors: [],
  incidents: [],
  events: [],
  ...over,
});

describe("renderPage", () => {
  it("gives a short incident a duration, not a relative time", () => {
    const html = renderPage(
      status({
        events: [
          {
            monitor: "a",
            name: "A",
            kind: "incident",
            at: 1_800_000_000,
            until: 1_800_000_045,
            day: null,
            reason: "x",
          },
        ],
      }),
    );
    expect(html).not.toContain("lasted just now");
    expect(html).toContain("lasted 45s");
  });
});
