import { checkHeartbeat, dayKey, evaluate, runHttpCheck, type RecentSample, type Sample, type State } from "./check.ts";
import type { Config, Monitor } from "./config.ts";
import * as db from "./db.ts";
import { notify, type Event } from "./notify.ts";
import { WINDOW_DAYS } from "./status.ts";

export type RunResult = {
  monitor: string;
  state: State;
  sample: Sample;
  transition?: "opened" | "resolved";
  reason?: string;
};

/** How many recent samples the alarm rules need to see. */
function windowSize(m: Monitor): number {
  const byCount = (m.failuresBeforeAlarm ?? 1) + 1;
  const byDuration = m.failingFor ? Math.ceil(m.failingFor / m.interval) + 2 : 0;
  return Math.min(200, Math.max(5, byCount, byDuration));
}

/**
 * One cron tick: check every monitor whose interval has elapsed, record all the
 * results in one batch, then open or resolve incidents and notify on the
 * transitions.
 *
 * Monitors are independent — one that throws is logged and the rest continue.
 * D1 calls count as subrequests and the free plan allows 50 a run, so the
 * database is touched a fixed handful of times however many monitors there are.
 */
export async function runChecks(
  d1: D1Database,
  config: Config,
  now: number,
  fetchImpl: typeof fetch = fetch,
): Promise<RunResult[]> {
  const [states, open, heartbeats] = await Promise.all([
    db.monitorStates(d1),
    db.openIncidents(d1),
    db.getHeartbeats(d1),
  ]);

  // A cron minute never lands exactly on the interval boundary, so a 60s
  // monitor checked at :00.4 would be skipped at :00.9 and run every other
  // minute. The slack makes "due" mean "due within this tick".
  const slack = 5;
  const due = config.monitors.filter((m) => {
    const at = states.get(m.id)?.ts;
    return at === undefined || now - at >= m.interval - slack;
  });

  const settled = await Promise.allSettled(
    due.map((m) => checkOne(m, now, states.get(m.id)?.recent ?? [], heartbeats.get(m.id) ?? null, fetchImpl)),
  );

  const checked: Checked[] = [];
  settled.forEach((r, i) => {
    if (r.status === "rejected") console.error(`monitor ${due[i]!.id} failed:`, r.reason);
    else if (r.value) checked.push(r.value);
  });

  await db.recordResults(
    d1,
    checked.map((c) => ({ monitor: c.monitor.id, ts: now, sample: c.sample, recent: c.recent })),
  );

  const results = await Promise.all(checked.map((c) => settle(d1, c, now, open.has(c.monitor.id))));
  const events = results.flatMap((r, i): Event[] =>
    r.transition
      ? [{ monitor: checked[i]!.monitor, event: r.transition === "opened" ? "down" : "up", reason: r.reason!, at: now }]
      : [],
  );
  for (const e of await notify(events, fetchImpl)) console.error("notify failed:", e.message);

  if (Math.floor(now / 60) % 60 === 0) {
    await db.pruneDaily(d1, dayKey(now - WINDOW_DAYS * 86400));
  }
  return results;
}

type Checked = { monitor: Monitor; sample: Sample; recent: RecentSample[]; state: State };

async function checkOne(
  m: Monitor,
  now: number,
  previous: RecentSample[],
  lastPing: number | null,
  fetchImpl: typeof fetch,
): Promise<Checked | null> {
  const sample = m.type === "http" ? await runHttpCheck(m, fetchImpl) : checkHeartbeat(m, lastPing, now);
  // A heartbeat that has never been pinged has no data yet.
  if (sample === null) return null;

  const latest: RecentSample = { ts: now, ok: sample.ok ? 1 : 0, degraded: sample.ok && sample.degraded ? 1 : 0 };
  const recent = [latest, ...previous].slice(0, windowSize(m));
  return { monitor: m, sample, recent, state: evaluate(m, recent, now) };
}

async function settle(
  d1: D1Database,
  { monitor: m, sample, state }: Checked,
  now: number,
  hasOpenIncident: boolean,
): Promise<RunResult> {
  if (state === "down" && !hasOpenIncident) {
    const reason = sample.error ?? "failing";
    await db.openIncident(d1, m.id, now, reason);
    return { monitor: m.id, state, sample, transition: "opened", reason };
  }
  if (state !== "down" && hasOpenIncident) {
    await db.resolveIncident(d1, m.id, now);
    return { monitor: m.id, state, sample, transition: "resolved", reason: "back to normal" };
  }
  return { monitor: m.id, state, sample };
}
