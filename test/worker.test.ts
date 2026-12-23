import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadConfig } from "../src/config.ts";
import { createWorker } from "../src/index.ts";
import { REPO } from "../src/page.ts";
import { LATEST_MIGRATION, VERSION } from "../src/version.ts";
import source from "./status.yaml";

const worker = createWorker(source);
const config = loadConfig(source, env as unknown as Record<string, unknown>);
const heartbeat = config.monitors.find((m) => m.type === "heartbeat");
const http = config.monitors.find((m) => m.type === "http")!;
if (!heartbeat || heartbeat.type !== "heartbeat") throw new Error("status.yaml needs a heartbeat monitor");

const get = async (path: string, init?: RequestInit) => {
  const ctx = createExecutionContext();
  const res = await worker.fetch(new Request(`https://${crypto.randomUUID()}.status.test${path}`, init), env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
};

beforeEach(async () => {
  await env.DB.exec("DELETE FROM monitor_state");
  await env.DB.exec("DELETE FROM daily");
  await env.DB.exec("DELETE FROM incidents");
  await env.DB.exec("DELETE FROM heartbeats");
});

describe("GET /", () => {
  it("renders every monitor from status.yaml", async () => {
    const res = await get("/");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/text\/html/);

    const html = await res.text();
    expect(html).toContain(config.title);
    for (const m of config.monitors) expect(html).toContain(m.name);
    // 90 day bars per monitor, all grey before any check has run.
    expect(html.match(/class="bar--none"/g)).toHaveLength(config.monitors.length * 90);
    expect(html).toContain("Waiting for the first check");
  });

  it("credits the source repo in the footer", async () => {
    const html = await get("/").then((r) => r.text());
    expect(html).toContain("Powered by");
    expect(html).toContain(REPO);
  });

  it("shows the version it is running, so a bug report can name it", async () => {
    expect(await get("/").then((r) => r.text())).toContain(`v${VERSION}`);
  });

  it("shows an incident banner while a monitor is down", async () => {
    const now = Math.floor(Date.now() / 1000);
    await env.DB.prepare("INSERT INTO incidents (monitor, started_at, reason) VALUES (?, ?, ?)")
      .bind(http.id, now - 600, "unexpected status 503")
      .run();

    const html = await get("/").then((r) => r.text());
    expect(html).toContain("Some systems are down");
    expect(html).toContain("unexpected status 503");
    expect(html).toContain('class="status status--down"');
  });

  it("escapes values that come from the config and the database", async () => {
    await env.DB.prepare("INSERT INTO incidents (monitor, started_at, reason) VALUES (?, ?, ?)")
      .bind(http.id, 1, "<script>alert(1)</script>")
      .run();
    const html = await get("/").then((r) => r.text());
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  });
});

describe("caching", () => {
  it("serves a repeat request from the cache instead of the database", async () => {
    const url = `https://${crypto.randomUUID()}.status.test/api/status`;
    const fetchOnce = async () => {
      const ctx = createExecutionContext();
      const res = await worker.fetch(new Request(url), env, ctx);
      await waitOnExecutionContext(ctx);
      return res.json<{ incidents: unknown[] }>();
    };
    expect((await fetchOnce()).incidents).toHaveLength(0);
    await env.DB.prepare("INSERT INTO incidents (monitor, started_at, reason) VALUES (?, ?, 'x')")
      .bind(http.id, 1)
      .run();
    expect((await fetchOnce()).incidents).toHaveLength(0);
  });
});

describe("event history", () => {
  const badDay = (monitor: string, daysAgo: number, fail = 1, degraded = 0) => {
    const day = new Date(Date.now() - daysAgo * 86400_000).toISOString().slice(0, 10);
    return env.DB.prepare("INSERT INTO daily (monitor, day, ok, fail, degraded) VALUES (?, ?, 100, ?, ?)")
      .bind(monitor, day, fail, degraded)
      .run();
  };

  // The bug this section exists for: a day can be red or amber without an
  // incident behind it, and the page used to show the colour and nothing else.
  it("lists a bad day that never opened an incident", async () => {
    await badDay(http.id, 1, 3);
    const html = await get("/").then((r) => r.text());
    expect(html).toContain("Event history");
    expect(html).toContain("3 checks of 103 failed");
  });

  it("lists a slow day, which never opens an incident at all", async () => {
    await badDay(http.id, 1, 0, 7);
    expect(await get("/").then((r) => r.text())).toContain("Slow responses");
  });

  it("shows five events and puts the rest behind an expander", async () => {
    for (let d = 1; d <= 8; d++) await badDay(http.id, d);
    const html = await get("/").then((r) => r.text());

    expect(html.match(/class="event event--/g)).toHaveLength(8);
    // Five in the open list, the other three inside the details.
    const [open] = html.split("<details");
    expect(open!.match(/class="event event--/g)).toHaveLength(5);
    expect(html).toContain("Show 3 older events");
  });

  it("filters the history to one service", async () => {
    const other = config.monitors.find((m) => m.id !== http.id)!;
    await badDay(http.id, 1);
    await badDay(other.id, 2);

    const html = await get(`/?monitor=${other.id}`).then((r) => r.text());
    expect(html.match(/class="event event--/g)).toHaveLength(1);
    expect(html).toContain(`<option value="${other.id}" selected>`);
    // The cards are never filtered — the page still reports every service.
    for (const m of config.monitors) expect(html).toContain(m.name);
  });

  it("says so when the filtered service has no events", async () => {
    await badDay(http.id, 1);
    const other = config.monitors.find((m) => m.id !== http.id)!;
    const html = await get(`/?monitor=${other.id}`).then((r) => r.text());
    expect(html).toContain(`No events for ${other.name} in the last 90 days.`);
  });

  it("ignores an unknown monitor rather than showing an empty page", async () => {
    await badDay(http.id, 1);
    const html = await get("/?monitor=nope").then((r) => r.text());
    expect(html.match(/class="event event--/g)).toHaveLength(1);
  });

  it("has nothing to show on a clean window", async () => {
    expect(await get("/").then((r) => r.text())).toContain("No events in the last 90 days.");
  });
});

describe("uptime figure", () => {
  it("is labelled with the days it was measured over, not the window length", async () => {
    const day = new Date().toISOString().slice(0, 10);
    await env.DB.prepare("INSERT INTO daily (monitor, day, ok, fail, degraded) VALUES (?, ?, 999, 1, 0)")
      .bind(http.id, day)
      .run();

    const html = await get("/").then((r) => r.text());
    // One day of data in a 90-day window: 99.90% over 1 day.
    expect(html).toContain("99.90% over 1 day");
    expect(html).not.toContain("99.90% uptime over the last 90 days");
  });
});

describe("GET /llms.txt", () => {
  it("serves the reference as plain text, CORS-open", async () => {
    const res = await get("/llms.txt");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/text\/plain/);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");

    const text = await res.text();
    // The reference is only useful to an agent if it covers both halves: how to
    // read a running page, and how to configure one.
    expect(text).toContain("/api/status");
    expect(text).toContain("expect_body");
    expect(text).toContain("period");
  });

  it("is linked from the page, so an agent can find it without guessing", async () => {
    expect(await get("/").then((r) => r.text())).toContain('href="/llms.txt"');
  });
});

describe("GET /api/status", () => {
  it("returns the same data as JSON", async () => {
    const res = await get("/api/status");
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");

    const body = (await res.json()) as {
      monitors: unknown[];
      overall: string;
      windowDays: number;
      events: unknown[];
    };
    expect(body.windowDays).toBe(90);
    expect(body.overall).toBe("unknown");
    expect(body.monitors).toHaveLength(config.monitors.length);
    expect(body.monitors[0]).toMatchObject({ id: http.id, name: http.name, uptime: null, observedDays: 0 });
    expect(body.events).toEqual([]);
  });
});

describe("GET /ping/:id", () => {
  const token = heartbeat.token!;
  const lastPing = () =>
    env.DB.prepare("SELECT last_ping FROM heartbeats WHERE monitor = ?").bind(heartbeat.id).first();

  it("records a ping when the token matches", async () => {
    expect((await get(`/ping/${heartbeat.id}?token=${token}`)).status).toBe(200);
    expect(await lastPing()).not.toBeNull();
  });

  it("accepts the token as a bearer header", async () => {
    const res = await get(`/ping/${heartbeat.id}`, { headers: { authorization: `Bearer ${token}` } });
    expect(res.status).toBe(200);
  });

  it("rejects a missing or wrong token", async () => {
    expect((await get(`/ping/${heartbeat.id}`)).status).toBe(401);
    expect((await get(`/ping/${heartbeat.id}?token=nope`)).status).toBe(401);
    expect(await lastPing()).toBeNull();
  });

  it("accepts a lower-case bearer scheme", async () => {
    const res = await get(`/ping/${heartbeat.id}`, { headers: { authorization: `bearer ${token}` } });
    expect(res.status).toBe(200);
    expect(await lastPing()).not.toBeNull();
  });

  it("accepts a POST as well as a GET", async () => {
    const res = await get(`/ping/${heartbeat.id}?token=${token}`, { method: "POST" });
    expect(res.status).toBe(200);
    expect(await lastPing()).not.toBeNull();
  });

  it("rejects a wrong bearer token and records nothing", async () => {
    const res = await get(`/ping/${heartbeat.id}`, { method: "POST", headers: { authorization: "Bearer nope" } });
    expect(res.status).toBe(401);
    expect(await lastPing()).toBeNull();
  });

  it("takes pings without a token when the monitor sets none", async () => {
    const open = createWorker("monitors:\n  - name: Open job\n    type: heartbeat\n    period: 1h\n");
    const ctx = createExecutionContext();
    const res = await open.fetch(new Request("https://status.test/ping/open-job"), env, ctx);
    await waitOnExecutionContext(ctx);

    expect(res.status).toBe(200);
    expect(await env.DB.prepare("SELECT last_ping FROM heartbeats WHERE monitor = 'open-job'").first()).not.toBeNull();
  });

  it("404s for an unknown id and for an HTTP monitor", async () => {
    expect((await get("/ping/nope")).status).toBe(404);
    expect((await get(`/ping/${http.id}`)).status).toBe(404);
  });
});

describe("scheduled", () => {
  it("checks monitors and writes samples", async () => {
    // Without this the checks reach the real network, which miniflare blocks
    // with an opaque error rather than a useful failure.
    const seen: string[] = [];
    vi.stubGlobal("fetch", async (input: RequestInfo) => {
      seen.push(String(input));
      return new Response('{"status":"ok"}', { status: 200 });
    });

    const ctx = createExecutionContext();
    await worker.scheduled({ cron: "* * * * *", scheduledTime: Date.now() } as ScheduledController, env, ctx);
    await waitOnExecutionContext(ctx);

    // Heartbeats that have never been pinged record nothing, so only the HTTP
    // monitors show up.
    const httpIds = config.monitors
      .filter((m) => m.type === "http")
      .map((m) => m.id)
      .sort();
    const { results } = await env.DB.prepare("SELECT monitor FROM monitor_state").all<{ monitor: string }>();
    expect(results.map((r) => r.monitor).sort()).toEqual(httpIds);
    expect(seen).toHaveLength(httpIds.length);
  });

  afterEach(() => vi.unstubAllGlobals());
});

describe("failures", () => {
  const request = async (w: ReturnType<typeof createWorker>, path: string, e: Env) => {
    const ctx = createExecutionContext();
    const res = await w.fetch(new Request(`https://${crypto.randomUUID()}.status.test${path}`), e, ctx);
    await waitOnExecutionContext(ctx);
    return res;
  };

  /** A database whose first `failures` batches reject, as when D1 is briefly unavailable. */
  const flaky = (failures: number): Env => {
    let left = failures;
    const db = {
      prepare: (q: string) => env.DB.prepare(q),
      batch: (stmts: D1PreparedStatement[]) =>
        left-- > 0 ? Promise.reject(new Error("D1 unavailable")) : env.DB.batch(stmts),
    } as unknown as D1Database;
    return { ...env, DB: db };
  };

  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it("answers a plain 500 for an unexpected error", async () => {
    const res = await request(createWorker(source), "/", flaky(1));
    expect(res.status).toBe(500);
    expect(res.headers.get("content-type")).toMatch(/text\/plain/);
    expect(await res.text()).toBe("internal error\n");
  });

  it("retries a failed migration on the next request", async () => {
    const w = createWorker(source);
    const e = flaky(1);
    expect((await request(w, "/", e)).status).toBe(500);
    expect((await request(w, "/", e)).status).toBe(200);
  });

  it("shows a broken config as a page that lists every problem, escaped", async () => {
    const bad = createWorker("monitors: [<script>");
    const res = await request(bad, "/", env);
    const html = await res.text();

    expect(res.status).toBe(500);
    expect(html).toContain("status.yaml is invalid");
    expect(html).toContain("<li><code>");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });

  it("reports /health as degraded rather than failing when the database is unreachable", async () => {
    const broken = {
      prepare: () => {
        throw new Error("D1 unavailable");
      },
      batch: () => Promise.reject(new Error("D1 unavailable")),
    } as unknown as D1Database;
    const res = await request(createWorker(source), "/health", { ...env, DB: broken });

    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ status: "degraded", migrationsApplied: false });
  });
});

describe("last checked", () => {
  const checkedAgo = async (seconds: number) => {
    const ts = Math.floor(Date.now() / 1000) - seconds;
    await env.DB.prepare(
      "INSERT INTO monitor_state (monitor, ts, ok, degraded, error, recent) VALUES (?, ?, 1, 0, NULL, '[]')",
    )
      .bind(http.id, ts)
      .run();
    return get("/").then((r) => r.text());
  };

  it("says just now for a fresh check", async () => {
    expect(await checkedAgo(5)).toContain("checked just now");
  });

  it("counts minutes, hours and days", async () => {
    expect(await checkedAgo(5 * 60 + 10)).toContain("checked 5m ago");
    await env.DB.exec("DELETE FROM monitor_state");
    expect(await checkedAgo(3 * 3600 + 60)).toContain("checked 3h ago");
    await env.DB.exec("DELETE FROM monitor_state");
    expect(await checkedAgo(2 * 86400 + 60)).toContain("checked 2d ago");
  });
});

describe("GET /health", () => {
  it("reports ok, the version, and the schema it expects", async () => {
    const res = await get("/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      status: "ok",
      version: VERSION,
      latestMigration: LATEST_MIGRATION,
      migrationsApplied: true,
    });
  });

  // The point of the endpoint: a deploy whose migration was never applied is
  // otherwise invisible until something reads a column that isn't there.
  // Pointing a monitor at your own /health turns it into a normal incident.
  it("answers 503 when the newest migration has not been applied", async () => {
    await env.DB.exec(`DELETE FROM d1_migrations WHERE name = '${LATEST_MIGRATION}'`);

    const res = await get("/health");
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ status: "degraded", migrationsApplied: false });
  });
});

describe("badges", () => {
  it("draws the overall state as an SVG", async () => {
    const res = await get("/badge.svg");
    expect(res.headers.get("content-type")).toBe("image/svg+xml");
    expect(await res.text()).toContain("no data");
  });

  it("draws one monitor's state", async () => {
    await env.DB.prepare("INSERT INTO incidents (monitor, started_at, reason) VALUES (?, ?, 'x')")
      .bind(http.id, 1)
      .run();
    expect(await get(`/badge/${http.id}.svg`).then((r) => r.text())).toContain("down");
  });

  it("404s for an unknown monitor", async () => {
    expect((await get("/badge/nope.svg")).status).toBe(404);
  });
});

describe("GET /feed.xml", () => {
  it("lists incidents as an Atom feed", async () => {
    await env.DB.prepare("INSERT INTO incidents (monitor, started_at, reason) VALUES (?, ?, ?)")
      .bind(http.id, Math.floor(Date.now() / 1000) - 60, "unexpected status 503")
      .run();
    const res = await get("/feed.xml");
    expect(res.headers.get("content-type")).toMatch(/application\/atom\+xml/);
    const xml = await res.text();
    expect(xml).toContain(`<title>Down: ${http.name}</title>`);
    expect(xml).toContain("unexpected status 503");
  });

  it("is linked from the page", async () => {
    expect(await get("/").then((r) => r.text())).toContain('type="application/atom+xml" href="/feed.xml"');
  });
});
