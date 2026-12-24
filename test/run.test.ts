import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { loadConfig, type Config } from "../src/config.ts";
import * as db from "../src/db.ts";
import { dayKey } from "../src/check.ts";
import { notify } from "../src/notify.ts";
import { runChecks } from "../src/run.ts";
import { buildStatus, dayStart, EVENT_LIMIT, WINDOW_DAYS } from "../src/status.ts";

const NOW = 1_800_000_000;

const config = (yaml: string): Config =>
  loadConfig(`
notify:
  ntfy: https://ntfy.test/topic
  webhook: https://hooks.test/incoming
monitors:
${yaml}`);

const site = (extra = "") => config(`  - name: Site\n    url: https://site.test/health\n${extra}`);

/** Records every outbound call and replies with whatever is queued. */
function fakeFetch(replies: (Response | Error)[]) {
  const calls: Call[] = [];
  const impl: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : (input as Request).url;
    calls.push({
      url,
      body: String(init?.body ?? ""),
      headers: Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>)),
    });
    const next = replies.shift();
    if (next instanceof Error) throw next;
    return next ?? new Response(null, { status: 200 });
  };
  return { impl, calls };
}

type Call = { url: string; body: string; headers: Record<string, string> };

/** Everything that is not a health check is a notification. */
const notifications = (calls: Call[]) => calls.filter((c) => !c.url.startsWith("https://site.test"));

/**
 * Wraps D1 so a test can read how many calls the code made and how many rows
 * D1 would bill as written. Free plan limits: 50 subrequests per cron run, with
 * D1 calls counted, and 100,000 rows written per day.
 */
function meter(real: D1Database) {
  const m = { calls: 0, written: 0 };
  const raw = new WeakMap<object, D1PreparedStatement>();
  const wrap = (s: D1PreparedStatement): D1PreparedStatement => {
    const p: D1PreparedStatement = new Proxy(s, {
      get(t, prop) {
        const v = (t as any)[prop];
        if (prop === "bind") return (...a: unknown[]) => wrap(v.apply(t, a));
        if (prop === "run" || prop === "all" || prop === "first") {
          return async (...a: unknown[]) => {
            m.calls++;
            const r = await v.apply(t, a);
            m.written += r?.meta?.rows_written ?? 0;
            return r;
          };
        }
        return typeof v === "function" ? v.bind(t) : v;
      },
    });
    raw.set(p, s);
    return p;
  };
  const db = new Proxy(real, {
    get(t, prop) {
      if (prop === "prepare") return (q: string) => wrap(t.prepare(q));
      if (prop === "batch") {
        return async (stmts: D1PreparedStatement[]) => {
          m.calls++;
          const rs = await t.batch(stmts.map((x) => raw.get(x) ?? x));
          for (const r of rs) m.written += r.meta?.rows_written ?? 0;
          return rs;
        };
      }
      const v = (t as any)[prop];
      return typeof v === "function" ? v.bind(t) : v;
    },
  });
  return { db, m };
}

beforeEach(async () => {
  await env.DB.exec("DELETE FROM monitor_state");
  await env.DB.exec("DELETE FROM daily");
  await env.DB.exec("DELETE FROM incidents");
  await env.DB.exec("DELETE FROM heartbeats");
});

describe("free plan budget", () => {
  const many = (n: number) =>
    config(Array.from({ length: n }, (_, i) => `  - name: M${i}\n    url: https://site.test/${i}`).join("\n"));

  it("spends one D1 call per phase, not per monitor, and two rows written per check", async () => {
    const c = many(40);
    await runChecks(env.DB, c, NOW + 60, fakeFetch([]).impl);

    const { db, m } = meter(env.DB);
    await runChecks(db, c, NOW + 120, fakeFetch([]).impl);

    // 40 fetches plus these must stay under the 50-subrequest cap.
    expect(m.calls).toBeLessThanOrEqual(5);
    expect(m.written).toBeLessThanOrEqual(2 * 40);
  });
});

describe("wide outage", () => {
  it("alerts a chat target once, however many monitors go down together", async () => {
    const monitors = Array.from({ length: 40 }, (_, i) => `  - name: M${i}\n    url: https://site.test/${i}`).join(
      "\n",
    );
    const c = loadConfig(`notify:\n  ntfy: https://ntfy.test/topic\nmonitors:\n${monitors}`);
    const down = () => fakeFetch(Array.from({ length: 40 }, () => new Response(null, { status: 503 })));
    await runChecks(env.DB, c, NOW, down().impl);

    const second = down();
    await runChecks(env.DB, c, NOW + 60, second.impl);
    expect(second.calls.length).toBeLessThanOrEqual(50);
    expect(notifications(second.calls)).toHaveLength(1);
  });
});

describe("retention", () => {
  it("keeps only the rollups the page can show", async () => {
    for (const ago of [WINDOW_DAYS + 1, WINDOW_DAYS - 1]) {
      await env.DB.prepare("INSERT INTO daily (monitor, day, ok, fail) VALUES ('site', ?, 100, 0)")
        .bind(dayKey(NOW - ago * 86400))
        .run();
    }
    await runChecks(env.DB, site(), NOW, fakeFetch([]).impl);

    const { results } = await env.DB.prepare("SELECT day FROM daily WHERE monitor = 'site' ORDER BY day").all<{
      day: string;
    }>();
    expect(results.map((r) => r.day)).toEqual([dayKey(NOW - (WINDOW_DAYS - 1) * 86400), dayKey(NOW)]);
  });
});

describe("runChecks", () => {
  it("records a passing check without opening an incident", async () => {
    const { impl } = fakeFetch([new Response(null, { status: 200 })]);
    const results = await runChecks(env.DB, site(), NOW, impl);

    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ monitor: "site", state: "up" });
    expect(results[0]!.transition).toBeUndefined();
    expect(await db.openIncidents(env.DB)).toEqual(new Map());
  });

  it("opens an incident and notifies after the second consecutive failure", async () => {
    const c = site();
    const first = fakeFetch([new Response(null, { status: 500 })]);
    expect((await runChecks(env.DB, c, NOW, first.impl))[0]!.state).toBe("degraded");
    expect(notifications(first.calls)).toHaveLength(0);

    const second = fakeFetch([new Response(null, { status: 500 })]);
    const r = (await runChecks(env.DB, c, NOW + 60, second.impl))[0]!;
    expect(r.state).toBe("down");
    expect(r.transition).toBe("opened");

    const incident = (await db.openIncidents(env.DB)).get("site")!;
    expect(incident.started_at).toBe(NOW + 60);
    expect(incident.reason).toBe("unexpected status 500");

    const sent = notifications(second.calls);
    expect(sent.map((s) => s.url).sort()).toEqual(["https://hooks.test/incoming", "https://ntfy.test/topic"]);
    expect(sent.find((s) => s.url.includes("ntfy"))!.headers.Title).toBe("DOWN: Site");
    expect(JSON.parse(sent.find((s) => s.url.includes("hooks"))!.body)).toMatchObject({
      monitor: "site",
      event: "down",
      reason: "unexpected status 500",
    });
  });

  it("resolves the incident and notifies on recovery", async () => {
    const c = site();
    for (const t of [0, 60]) {
      await runChecks(env.DB, c, NOW + t, fakeFetch([new Response(null, { status: 500 })]).impl);
    }
    expect((await db.openIncidents(env.DB)).has("site")).toBe(true);

    const recovery = fakeFetch([new Response(null, { status: 200 })]);
    const r = (await runChecks(env.DB, c, NOW + 120, recovery.impl))[0]!;
    expect(r.transition).toBe("resolved");
    expect((await db.openIncidents(env.DB)).has("site")).toBe(false);

    const sent = notifications(recovery.calls);
    expect(sent.find((s) => s.url.includes("ntfy"))!.headers.Title).toBe("RECOVERED: Site");
  });

  it("does not re-open or re-notify while an incident is already open", async () => {
    const c = site();
    for (const t of [0, 60]) {
      await runChecks(env.DB, c, NOW + t, fakeFetch([new Response(null, { status: 500 })]).impl);
    }
    const third = fakeFetch([new Response(null, { status: 500 })]);
    const r = (await runChecks(env.DB, c, NOW + 120, third.impl))[0]!;
    expect(r.transition).toBeUndefined();
    expect(notifications(third.calls)).toHaveLength(0);

    const { results } = await env.DB.prepare("SELECT COUNT(*) AS n FROM incidents").all<{ n: number }>();
    expect(results[0]!.n).toBe(1);
  });

  it("keeps recording the check when a notification target is down", async () => {
    const c = site();
    await runChecks(env.DB, c, NOW, fakeFetch([new Response(null, { status: 500 })]).impl);
    const broken = fakeFetch([
      new Response(null, { status: 500 }),
      new Error("ntfy unreachable"),
      new Error("webhook unreachable"),
    ]);
    const r = (await runChecks(env.DB, c, NOW + 60, broken.impl))[0]!;
    expect(r.transition).toBe("opened");
    expect((await db.openIncidents(env.DB)).has("site")).toBe(true);
  });

  it("skips a monitor whose interval has not elapsed", async () => {
    const c = site("    interval: 5m\n");
    expect(await runChecks(env.DB, c, NOW, fakeFetch([]).impl)).toHaveLength(1);
    expect(await runChecks(env.DB, c, NOW + 60, fakeFetch([]).impl)).toHaveLength(0);
    expect(await runChecks(env.DB, c, NOW + 300, fakeFetch([]).impl)).toHaveLength(1);
  });

  it("rolls results into the daily bucket", async () => {
    const c = site();
    await runChecks(env.DB, c, NOW, fakeFetch([new Response(null, { status: 200 })]).impl);
    await runChecks(env.DB, c, NOW + 60, fakeFetch([new Response(null, { status: 500 })]).impl);

    const rows = await db.dailySince(env.DB, "1970-01-01");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ monitor: "site", ok: 1, fail: 1, degraded: 0 });
  });

  // NOW is deliberately on an hour boundary — retention only runs on the tick
  // where `Math.floor(now / 60) % 60 === 0`.
  it("is anchored on an hour boundary", () => {
    expect(NOW % 3600).toBe(0);
  });

  it("carries on when one monitor throws and still checks the others", async () => {
    const c = config(`
  - name: Broken
    url: https://site.test/broken
  - name: Fine
    url: https://site.test/fine
`);
    const results = await runChecks(env.DB, c, NOW, async (input) => {
      if (String(input).includes("broken")) throw new Error("boom");
      return new Response(null, { status: 200 });
    });
    // The thrown error becomes a failed sample, not a lost monitor.
    expect(results.map((r) => r.monitor).sort()).toEqual(["broken", "fine"]);
  });
});

describe("heartbeat monitors", () => {
  const job = () =>
    config(`
  - name: Backup
    type: heartbeat
    period: 1h
    grace: 10m
`);

  it("records nothing until the first ping", async () => {
    expect(await runChecks(env.DB, job(), NOW, fakeFetch([]).impl)).toHaveLength(0);
  });

  it("passes while pings arrive on time", async () => {
    await db.recordPing(env.DB, "backup", NOW - 1800);
    const r = (await runChecks(env.DB, job(), NOW, fakeFetch([]).impl))[0]!;
    expect(r.state).toBe("up");
  });

  it("alarms once a ping is overdue", async () => {
    // period 1h + grace 10m = 4200s of slack.
    await db.recordPing(env.DB, "backup", NOW - 5000);
    const c = job();
    await runChecks(env.DB, c, NOW, fakeFetch([]).impl);
    const r = (await runChecks(env.DB, c, NOW + 60, fakeFetch([]).impl))[0]!;
    expect(r.state).toBe("down");
    expect(r.sample.error).toMatch(/no ping for/);
    expect((await db.openIncidents(env.DB)).has("backup")).toBe(true);
  });
});

describe("buildStatus", () => {
  it("reports no data before any check has run", async () => {
    const s = await buildStatus(env.DB, site(), NOW);
    expect(s.overall).toBe("unknown");
    expect(s.monitors[0]).toMatchObject({ uptime: null, state: "unknown", lastCheck: null });
    expect(s.monitors[0]!.days).toHaveLength(90);
    expect(new Set(s.monitors[0]!.days.map((d) => d.state))).toEqual(new Set(["none"]));
  });

  it("computes uptime and per-day state from the rollups", async () => {
    const c = site();
    // Yesterday: one pass. Today: one pass, one failure.
    await runChecks(env.DB, c, NOW - 86400, fakeFetch([new Response(null, { status: 200 })]).impl);
    await runChecks(env.DB, c, NOW, fakeFetch([new Response(null, { status: 200 })]).impl);
    await runChecks(env.DB, c, NOW + 60, fakeFetch([new Response(null, { status: 500 })]).impl);

    const s = await buildStatus(env.DB, c, NOW + 60);
    const m = s.monitors[0]!;
    expect(m.uptime).toBeCloseTo(2 / 3);
    expect(m.days.at(-1)!.state).toBe("down");
    expect(m.days.at(-2)!.state).toBe("up");
    expect(m.days.at(-3)!.state).toBe("none");
  });

  it("measures uptime over the days that have data, not the whole window", async () => {
    const c = site();
    await runChecks(env.DB, c, NOW - 86400, fakeFetch([new Response(null, { status: 200 })]).impl);
    await runChecks(env.DB, c, NOW, fakeFetch([new Response(null, { status: 200 })]).impl);

    const m = (await buildStatus(env.DB, c, NOW)).monitors[0]!;
    // Two days of data inside a 90-day window: 100%, not 2/90.
    expect(m.uptime).toBe(1);
    expect(m.observedDays).toBe(2);
    expect(m.days).toHaveLength(90);
  });

  it("takes the worst monitor as the overall state", async () => {
    const c = config(`
  - name: Good
    url: https://site.test/good
  - name: Bad
    url: https://site.test/bad
`);
    const reply: typeof fetch = async (input) =>
      new Response(null, { status: String(input).includes("bad") ? 500 : 200 });
    await runChecks(env.DB, c, NOW, reply);
    await runChecks(env.DB, c, NOW + 60, reply);

    const s = await buildStatus(env.DB, c, NOW + 60);
    expect(s.overall).toBe("down");
    expect(s.monitors.find((m) => m.id === "good")!.state).toBe("up");
    expect(s.monitors.find((m) => m.id === "bad")!.state).toBe("down");
    expect(s.incidents.map((i) => i.monitor)).toEqual(["bad"]);
  });
});

/**
 * A red or amber bar does not imply an incident: a single failed check colours
 * the day red without meeting `failures_before_alarm`, and a slow-but-passing
 * check colours it amber and never alarms at all. The history is built from the
 * same rollups the bars are, so every colour on the page has a row explaining it.
 */
describe("notices", () => {
  it("lists only the notices in effect now", async () => {
    const c = loadConfig(`
notices:
  - title: Past
    until: 2020-01-01T00:00:00Z
  - title: Now
  - title: Later
    from: 2099-01-01T00:00:00Z
monitors:
  - name: Site
    url: https://site.test
`);
    expect((await buildStatus(env.DB, c, NOW)).notices.map((n) => n.title)).toEqual(["Now"]);
  });
});

describe("event history", () => {
  const events = async (c: Config, now = NOW) => (await buildStatus(env.DB, c, now)).events;

  /** Writes a rollup day directly — the shape a bar is drawn from. */
  const day = (monitor: string, day: string, ok: number, fail: number, degraded = 0) =>
    env.DB.prepare("INSERT INTO daily (monitor, day, ok, fail, degraded) VALUES (?, ?, ?, ?, ?)")
      .bind(monitor, day, ok, fail, degraded)
      .run();

  const today = dayKey(NOW);
  const yesterday = dayKey(NOW - 86400);

  it("explains a failed day that never opened an incident", async () => {
    await day("site", today, 1439, 1);

    expect(await events(site())).toEqual([
      {
        monitor: "site",
        name: "Site",
        kind: "outage",
        at: dayStart(today),
        until: null,
        day: today,
        reason: "1 check of 1440 failed",
      },
    ]);
  });

  it("colours a failed day amber while its pass rate stays above day_down_below", async () => {
    const c = loadConfig(`
day_down_below: 99.5
monitors:
  - name: Site
    url: https://site.test/health
`);
    await day("site", yesterday, 1439, 1);
    await day("site", today, 1400, 40);

    const m = (await buildStatus(env.DB, c, NOW)).monitors[0]!;
    expect(m.days.find((d) => d.day === yesterday)!.state).toBe("degraded");
    expect(m.days.find((d) => d.day === today)!.state).toBe("down");

    const list = await events(c);
    expect(list.find((e) => e.day === yesterday)).toMatchObject({ kind: "degraded", reason: "1 check of 1440 failed" });
    expect(list.find((e) => e.day === today)).toMatchObject({ kind: "outage" });
  });

  it("keeps a day green while its checks that passed in time stay above day_degraded_below", async () => {
    const c = loadConfig(`
day_down_below: 99.5
day_degraded_below: 99.5
monitors:
  - name: Site
    url: https://site.test/health
`);
    const before = dayKey(NOW - 2 * 86400);
    await day("site", before, 1439, 1);
    await day("site", yesterday, 1440, 0, 2);
    await day("site", today, 1440, 0, 17);

    const m = (await buildStatus(env.DB, c, NOW)).monitors[0]!;
    expect(m.days.find((d) => d.day === before)!.state).toBe("up");
    expect(m.days.find((d) => d.day === yesterday)!.state).toBe("up");
    expect(m.days.find((d) => d.day === today)!.state).toBe("degraded");

    const list = await events(c);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ kind: "degraded", day: today });
  });

  it("explains a slow day, which never alarms at all", async () => {
    await day("site", today, 1440, 0, 12);

    const [e] = await events(site());
    expect(e).toMatchObject({ kind: "degraded", day: today });
    expect(e!.reason).toContain("12 checks of 1440");
  });

  it("says nothing about a clean day", async () => {
    await day("site", today, 1440, 0);
    expect(await events(site())).toEqual([]);
  });

  it("reports an incident once, not again as a bad day", async () => {
    const c = site();
    await day("site", yesterday, 1400, 40);
    await env.DB.prepare("INSERT INTO incidents (monitor, started_at, resolved_at, reason) VALUES (?, ?, ?, ?)")
      .bind("site", NOW - 86400, NOW - 80000, "unexpected status 503")
      .run();

    const list = await events(c);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ kind: "incident", reason: "unexpected status 503", until: NOW - 80000 });
  });

  it("keeps covering days for an incident that is still open", async () => {
    await day("site", yesterday, 1400, 40);
    await day("site", today, 700, 20);
    await env.DB.prepare("INSERT INTO incidents (monitor, started_at, reason) VALUES (?, ?, ?)")
      .bind("site", NOW - 86400, "down")
      .run();

    const list = await events(site());
    expect(list.map((e) => e.kind)).toEqual(["incident"]);
    expect(list[0]!.until).toBeNull();
  });

  it("orders newest first across monitors and carries the display name", async () => {
    const c = config(`
  - name: Good
    url: https://site.test/good
  - name: Bad
    url: https://site.test/bad
`);
    await day("good", yesterday, 100, 1);
    await day("bad", today, 100, 5);

    expect((await events(c)).map((e) => [e.name, e.day])).toEqual([
      ["Bad", today],
      ["Good", yesterday],
    ]);
  });

  it("caps each monitor's history so one noisy service cannot bury another", async () => {
    const c = config(`
  - name: Noisy
    url: https://site.test/noisy
  - name: Quiet
    url: https://site.test/quiet
`);
    for (let i = 0; i < EVENT_LIMIT + 10; i++) await day("noisy", dayKey(NOW - i * 86400), 100, 1);
    await day("quiet", dayKey(NOW - 80 * 86400), 100, 1);

    const list = await events(c);
    expect(list.filter((e) => e.monitor === "noisy")).toHaveLength(EVENT_LIMIT);
    // The quiet monitor's single old event survives the noise.
    expect(list.filter((e) => e.monitor === "quiet")).toHaveLength(1);
  });

  it("keeps a quiet monitor's incident when a noisy one has many", async () => {
    const c = config(`
  - name: Noisy
    url: https://site.test/noisy
  - name: Quiet
    url: https://site.test/quiet
`);
    await env.DB.prepare(
      "INSERT INTO incidents (monitor, started_at, resolved_at, reason) VALUES ('quiet', ?, ?, 'old')",
    )
      .bind(NOW - 80 * 86400, NOW - 80 * 86400 + 600)
      .run();
    for (let i = 0; i < EVENT_LIMIT + 10; i++) {
      await env.DB.prepare(
        "INSERT INTO incidents (monitor, started_at, resolved_at, reason) VALUES ('noisy', ?, ?, 'x')",
      )
        .bind(NOW - i * 3600, NOW - i * 3600 + 60)
        .run();
    }

    const list = await events(c);
    expect(list.filter((e) => e.monitor === "quiet" && e.kind === "incident")).toHaveLength(1);
  });

  it("ignores days that fell out of the 90-day window", async () => {
    await day("site", dayKey(NOW - 120 * 86400), 100, 5);
    expect(await events(site())).toEqual([]);
  });
});

describe("notify", () => {
  const monitor = (extra: string) => config(`  - name: Site\n    url: https://site.test/health\n${extra}`).monitors[0]!;
  const event = (m: ReturnType<typeof monitor>, kind: "down" | "up") => ({
    monitor: m,
    event: kind,
    reason: "unexpected status 503",
    at: NOW,
  });

  it("sends one chat message per target for every monitor that changed in a run", async () => {
    const c = config(`  - name: Site\n    url: https://site.test/a\n  - name: API\n    url: https://site.test/b`);
    const [a, b] = c.monitors;
    const { impl, calls } = fakeFetch([]);
    await notify([event(a!, "down"), event(b!, "down")], impl);

    const ntfy = calls.filter((x) => x.url === "https://ntfy.test/topic");
    expect(ntfy).toHaveLength(1);
    expect(ntfy[0]!.headers.Title).toBe("DOWN: Site, API");
    expect(ntfy[0]!.body).toBe("Site: unexpected status 503\nAPI: unexpected status 503");
    expect(calls.filter((x) => x.url === "https://hooks.test/incoming")).toHaveLength(2);
  });

  it("posts Slack and Discord the message in the shape each expects", async () => {
    const m = loadConfig(`
notify:
  slack: https://hooks.slack.test/T0/B0/x
  discord: https://discord.test/api/webhooks/1/x
monitors:
  - name: Site
    url: https://site.test/health
`).monitors[0]!;
    const { impl, calls } = fakeFetch([]);
    await notify([event(m, "down")], impl);

    const text = "DOWN Site: unexpected status 503";
    expect(JSON.parse(calls.find((x) => x.url.includes("slack"))!.body)).toEqual({ text });
    expect(JSON.parse(calls.find((x) => x.url.includes("discord"))!.body)).toEqual({ content: text });
  });

  it("sends ntfy a loud urgent message when a monitor goes down", async () => {
    const { impl, calls } = fakeFetch([]);
    const m = monitor("");
    await notify([event(m, "down")], impl);

    const ntfy = calls.find((c) => c.url === "https://ntfy.test/topic")!;
    expect(ntfy.headers).toMatchObject({ Title: "DOWN: Site", Priority: "urgent", Tags: "rotating_light" });
    expect(ntfy.body).toBe("unexpected status 503");
  });

  it("sends ntfy a default priority message on recovery", async () => {
    const { impl, calls } = fakeFetch([]);
    await notify([event(monitor(""), "up")], impl);

    const ntfy = calls.find((c) => c.url === "https://ntfy.test/topic")!;
    expect(ntfy.headers).toMatchObject({ Title: "RECOVERED: Site", Priority: "default", Tags: "white_check_mark" });
  });

  it("posts the webhook a JSON body with an ISO timestamp", async () => {
    const { impl, calls } = fakeFetch([]);
    await notify([event(monitor(""), "down")], impl);

    const hook = calls.find((c) => c.url === "https://hooks.test/incoming")!;
    expect(hook.headers["content-type"]).toBe("application/json");
    expect(JSON.parse(hook.body)).toEqual({
      monitor: "site",
      name: "Site",
      event: "down",
      reason: "unexpected status 503",
      at: new Date(NOW * 1000).toISOString(),
    });
  });

  it("sends the configured headers to each target", async () => {
    const m = loadConfig(`
notify:
  ntfy:
    url: https://ntfy.test/topic
    headers:
      Authorization: Bearer ntfy-secret
  webhook:
    url: https://hooks.test/incoming
    headers:
      x-key: abc
monitors:
  - name: Site
    url: https://site.test/health
`).monitors[0]!;
    const { impl, calls } = fakeFetch([]);
    await notify([event(m, "down")], impl);

    expect(calls.find((c) => c.url.startsWith("https://ntfy"))!.headers.Authorization).toBe("Bearer ntfy-secret");
    expect(calls.find((c) => c.url.startsWith("https://hooks"))!.headers["x-key"]).toBe("abc");
  });

  it("signs the webhook body when a secret is set", async () => {
    const m = loadConfig(`
notify:
  webhook:
    url: https://hooks.test/incoming
    secret: s3cret
monitors:
  - name: Site
    url: https://site.test/health
`).monitors[0]!;
    const { impl, calls } = fakeFetch([]);
    await notify([event(m, "down")], impl);

    const hook = calls[0]!;
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode("s3cret"),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(hook.body)));
    const hex = [...mac].map((b) => b.toString(16).padStart(2, "0")).join("");
    expect(hook.headers["x-uptime-signature"]).toBe(`sha256=${hex}`);
  });

  it("fires both targets and reports no errors when both succeed", async () => {
    const { impl, calls } = fakeFetch([]);
    expect(await notify([event(monitor(""), "down")], impl)).toEqual([]);
    expect(calls.map((c) => c.url).sort()).toEqual(["https://hooks.test/incoming", "https://ntfy.test/topic"]);
  });

  it("returns a rejected fetch as an error and still reaches the other target", async () => {
    const { impl, calls } = fakeFetch([new Error("ntfy unreachable")]);
    const errors = await notify([event(monitor(""), "down")], impl);

    expect(errors.map((e) => e.message)).toEqual(["ntfy unreachable"]);
    expect(calls).toHaveLength(2);
  });

  it("returns a non-2xx response as an error naming the status", async () => {
    const { impl } = fakeFetch([new Response(null, { status: 200 }), new Response(null, { status: 502 })]);
    const errors = await notify([event(monitor(""), "down")], impl);

    expect(errors.map((e) => e.message)).toEqual(["notify target returned 502"]);
  });

  it("does nothing for a monitor with no targets", async () => {
    const m = loadConfig("monitors:\n  - name: Site\n    url: https://site.test/health\n").monitors[0]!;
    const { impl, calls } = fakeFetch([]);
    expect(await notify([event(m, "down")], impl)).toEqual([]);
    expect(calls).toHaveLength(0);
  });
});
