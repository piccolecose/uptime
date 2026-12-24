import { describe, expect, it } from "vitest";
import { renderPage, type PageOptions } from "../src/page.ts";
import type { MonitorStatus, Status } from "../src/status.ts";

const NOW = 1_800_000_000;
const defaults: PageOptions = { theme: { mode: "auto" }, showPoweredBy: true, timeZone: "UTC" };

const status = (over: Partial<Status> = {}): Status => ({
  title: "Status",
  version: "0.0.0",
  generatedAt: NOW,
  windowDays: 90,
  overall: "up",
  monitors: [],
  notices: [],
  incidents: [],
  events: [],
  ...over,
});

const monitor = (name: string, group?: string): MonitorStatus => ({
  id: name.toLowerCase(),
  name,
  group,
  type: "http",
  state: "up",
  uptime: 1,
  observedDays: 1,
  days: [],
  lastCheck: NOW,
  lastError: null,
  incident: null,
});

const render = (s: Partial<Status> = {}, page: Partial<PageOptions> = {}) =>
  renderPage(status(s), { ...defaults, ...page });

describe("renderPage", () => {
  it("gives a short incident a duration, not a relative time", () => {
    const html = render({
      events: [{ monitor: "a", name: "A", kind: "incident", at: NOW, until: NOW + 45, day: null, reason: "x" }],
    });
    expect(html).not.toContain("lasted just now");
    expect(html).toContain("lasted 45s");
  });

  it("applies the theme", () => {
    const html = render(
      {},
      {
        theme: {
          mode: "dark",
          accent: "#0055ff",
          logo: "https://acme.test/logo.svg",
          favicon: "https://acme.test/f.ico",
          css: ".card{color:red}</style><script>x</script>",
        },
      },
    );
    expect(html).toContain('<html lang="en" data-theme="dark">');
    expect(html).toContain("--tt-color-accent:#0055ff");
    expect(html).toContain('<img class="tt-mark__logo" src="https://acme.test/logo.svg" alt="">');
    expect(html).toContain('<link rel="icon" href="https://acme.test/f.ico">');
    expect(html).toContain(".card{color:red}");
    expect(html).not.toContain("</style><script>");
  });

  it("credits the project in the footer unless told not to", () => {
    expect(render()).toContain("Powered by");
    expect(render({}, { showPoweredBy: false })).not.toContain("Powered by");
  });

  it("shows times in the configured zone", () => {
    expect(render({}, { timeZone: "America/New_York" })).toContain("Updated 15 Jan, 03:00 GMT-5");
  });

  it("sections monitors by group", () => {
    const html = render({ monitors: [monitor("A", "Public"), monitor("B", "Internal"), monitor("C", "Public")] });
    expect(html.indexOf(">Public</h2>")).toBeLessThan(html.indexOf(">Internal</h2>"));
    expect(html.indexOf(">C</h3>")).toBeLessThan(html.indexOf(">Internal</h2>"));
  });

  it("shows notices above the status", () => {
    const html = render({ notices: [{ title: "Maintenance <tonight>", body: "Brief pause." }] });
    expect(html).toContain("Maintenance &lt;tonight&gt;");
    expect(html.indexOf("Maintenance")).toBeLessThan(html.indexOf('class="banner'));
  });
});
