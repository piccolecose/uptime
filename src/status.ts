import { dayKey, dayRange, type State } from "./check.ts";
import type { Config, Notice } from "./config.ts";
import * as db from "./db.ts";
import type { Incident } from "./db.ts";
import { VERSION } from "./version.ts";

export const WINDOW_DAYS = 90;

/** Per monitor, so a noisy one cannot push the others off the page. */
export const EVENT_LIMIT = 50;

export type DayState = "up" | "degraded" | "down" | "none";

export type Day = { day: string; state: DayState; ok: number; fail: number; degraded: number };

/**
 * `incident` comes from the incidents table. `outage` and `degraded` come from
 * the daily rollups, so every red or amber bar has a row that explains it even
 * when no alarm rule tripped.
 */
export type EventKind = "incident" | "outage" | "degraded";

export type StatusEvent = {
  monitor: string;
  name: string;
  kind: EventKind;
  /** Unix seconds. Incident start, or 00:00 UTC for a rollup day. */
  at: number;
  /** Incident end, `null` while open and always `null` for rollup days. */
  until: number | null;
  /** `YYYY-MM-DD` for a rollup day, `null` for an incident. */
  day: string | null;
  reason: string;
};

export type MonitorStatus = {
  id: string;
  name: string;
  description?: string;
  group?: string;
  type: "http" | "heartbeat";
  state: State;
  /** 0 to 1, or null before the first check. */
  uptime: number | null;
  /** Days in the window that recorded a check. `uptime` is measured over these. */
  observedDays: number;
  days: Day[];
  lastCheck: number | null;
  lastError: string | null;
  incident: Incident | null;
};

export type Status = {
  title: string;
  description?: string;
  link?: string;
  version: string;
  generatedAt: number;
  windowDays: number;
  overall: State;
  monitors: MonitorStatus[];
  /** Only those in effect now. */
  notices: Notice[];
  incidents: Incident[];
  /** Incidents plus the bad days no incident covers, newest first. */
  events: StatusEvent[];
};

function dayState(
  row: { ok: number; fail: number; degraded: number } | undefined,
  downBelow: number,
  degradedBelow: number,
): DayState {
  if (!row || row.ok + row.fail === 0) return "none";
  const total = row.ok + row.fail;
  if (row.fail > 0 && (row.ok / total) * 100 < downBelow) return "down";
  const clean = row.ok - row.degraded;
  if (clean < total && (clean / total) * 100 < degradedBelow) return "degraded";
  return "up";
}

const RANK: Record<State, number> = { unknown: 0, up: 1, degraded: 2, down: 3 };

export function dayStart(day: string): number {
  return Math.floor(Date.parse(`${day}T00:00:00Z`) / 1000);
}

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** The days inside the window that an incident touches. */
function incidentDays(i: Incident, now: number, windowStart: number): string[] {
  const last = Math.min(i.resolved_at ?? now, now);
  const days: string[] = [];
  for (let t = dayStart(dayKey(Math.max(i.started_at, windowStart))); t <= last; t += 86400) days.push(dayKey(t));
  return days;
}

function rollupEvent(m: MonitorStatus, d: Day): StatusEvent | null {
  if (d.state === "up") return null;
  const base = { monitor: m.id, name: m.name, at: dayStart(d.day), until: null, day: d.day };
  if (d.fail > 0) {
    return {
      ...base,
      kind: d.state === "down" ? "outage" : "degraded",
      reason: `${plural(d.fail, "check")} of ${d.ok + d.fail} failed`,
    };
  }
  if (d.degraded > 0) {
    return {
      ...base,
      kind: "degraded",
      reason: `${plural(d.degraded, "check")} of ${d.ok} slower than the degraded threshold`,
    };
  }
  return null;
}

export async function buildStatus(d1: D1Database, config: Config, now: number): Promise<Status> {
  const days = dayRange(now, WINDOW_DAYS);
  const windowStart = dayStart(days[0]!);
  const [rows, last, open, incidents] = await Promise.all([
    db.dailySince(d1, days[0]!),
    db.monitorStates(d1),
    db.openIncidents(d1),
    db.recentIncidents(d1, windowStart, EVENT_LIMIT),
  ]);

  const byMonitor = new Map<string, Map<string, db.DailyRow>>();
  for (const r of rows) {
    let m = byMonitor.get(r.monitor);
    if (!m) byMonitor.set(r.monitor, (m = new Map()));
    m.set(r.day, r);
  }

  const monitors = config.monitors.map((m): MonitorStatus => {
    const perDay = byMonitor.get(m.id) ?? new Map<string, db.DailyRow>();
    const series = days.map((day) => {
      const row = perDay.get(day);
      return {
        day,
        state: dayState(row, config.dayDownBelow, config.dayDegradedBelow),
        ok: row?.ok ?? 0,
        fail: row?.fail ?? 0,
        degraded: row?.degraded ?? 0,
      };
    });
    const ok = series.reduce((n, d) => n + d.ok, 0);
    const total = ok + series.reduce((n, d) => n + d.fail, 0);
    const l = last.get(m.id);
    const incident = open.get(m.id) ?? null;

    let state: State = "unknown";
    if (incident) state = "down";
    else if (l) state = l.ok === 0 || l.degraded === 1 ? "degraded" : "up";

    return {
      id: m.id,
      name: m.name,
      description: m.description,
      group: m.group,
      type: m.type,
      state,
      uptime: total === 0 ? null : ok / total,
      observedDays: series.reduce((n, d) => n + (d.state === "none" ? 0 : 1), 0),
      days: series,
      lastCheck: l?.ts ?? null,
      lastError: l?.error ?? null,
      incident,
    };
  });

  return {
    title: config.title,
    description: config.description,
    link: config.link,
    version: VERSION,
    generatedAt: now,
    windowDays: WINDOW_DAYS,
    overall: monitors.reduce<State>((worst, m) => (RANK[m.state] > RANK[worst] ? m.state : worst), "unknown"),
    monitors,
    notices: config.notices.filter((n) => (n.from ?? 0) <= now && (n.until ?? Infinity) > now),
    incidents,
    events: buildEvents(monitors, incidents, open, now, windowStart),
  };
}

function buildEvents(
  monitors: MonitorStatus[],
  incidents: Incident[],
  open: Map<string, Incident>,
  now: number,
  windowStart: number,
): StatusEvent[] {
  const names = new Map(monitors.map((m) => [m.id, m.name]));

  // An open incident that started before the window still explains today's bar.
  const all = new Map<number, Incident>();
  for (const i of [...incidents, ...open.values()]) all.set(i.id, i);

  const covered = new Set<string>();
  const events: StatusEvent[] = [];
  for (const i of all.values()) {
    for (const day of incidentDays(i, now, windowStart)) covered.add(`${i.monitor}|${day}`);
    events.push({
      monitor: i.monitor,
      name: names.get(i.monitor) ?? i.monitor,
      kind: "incident",
      at: i.started_at,
      until: i.resolved_at,
      day: null,
      reason: i.reason,
    });
  }

  for (const m of monitors) {
    for (const d of m.days) {
      if (covered.has(`${m.id}|${d.day}`)) continue;
      const e = rollupEvent(m, d);
      if (e) events.push(e);
    }
  }

  const incidentFirst = (e: StatusEvent) => (e.kind === "incident" ? 0 : 1);
  events.sort((a, b) => b.at - a.at || incidentFirst(a) - incidentFirst(b));

  const kept = new Map<string, number>();
  return events.filter((e) => {
    const n = (kept.get(e.monitor) ?? 0) + 1;
    kept.set(e.monitor, n);
    return n <= EVENT_LIMIT;
  });
}
