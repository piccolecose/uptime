import type { RecentSample, Sample } from "./check.ts";
import { dayKey } from "./check.ts";

export type Incident = {
  id: number;
  monitor: string;
  started_at: number;
  resolved_at: number | null;
  reason: string;
};

export type DailyRow = { monitor: string; day: string; ok: number; fail: number; degraded: number };

export type MonitorState = RecentSample & { error: string | null; recent: RecentSample[] };

export type Result = { monitor: string; ts: number; sample: Sample; recent: RecentSample[] };

/**
 * Stores every monitor's latest result and its daily rollup in one batch: one
 * subrequest and two rows written per check, however many monitors ran.
 */
export async function recordResults(db: D1Database, results: Result[]) {
  if (results.length === 0) return;
  const state = db.prepare(
    `INSERT INTO monitor_state (monitor, ts, ok, degraded, error, recent) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (monitor) DO UPDATE SET
       ts = excluded.ts, ok = excluded.ok, degraded = excluded.degraded,
       error = excluded.error, recent = excluded.recent`,
  );
  const daily = db.prepare(
    `INSERT INTO daily (monitor, day, ok, fail, degraded) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (monitor, day) DO UPDATE SET
       ok = ok + excluded.ok,
       fail = fail + excluded.fail,
       degraded = degraded + excluded.degraded`,
  );
  await db.batch(
    results.flatMap(({ monitor, ts, sample: s, recent }) => {
      const ok = s.ok ? 1 : 0;
      const degraded = s.ok && s.degraded ? 1 : 0;
      return [
        state.bind(monitor, ts, ok, degraded, s.error, JSON.stringify(recent.map((r) => [r.ts, r.ok, r.degraded]))),
        daily.bind(monitor, dayKey(ts), ok, ok ? 0 : 1, degraded),
      ];
    }),
  );
}

/** Every monitor's latest result and recent window, in one read of a table with a row per monitor. */
export async function monitorStates(db: D1Database): Promise<Map<string, MonitorState>> {
  const { results } = await db
    .prepare(`SELECT monitor, ts, ok, degraded, error, recent FROM monitor_state`)
    .all<{ monitor: string; ts: number; ok: number; degraded: number; error: string | null; recent: string }>();
  return new Map(
    results.map((r) => [
      r.monitor,
      {
        ts: r.ts,
        ok: r.ok,
        degraded: r.degraded,
        error: r.error,
        recent: (JSON.parse(r.recent) as [number, number, number][]).map(([ts, ok, degraded]) => ({
          ts,
          ok,
          degraded,
        })),
      },
    ]),
  );
}

export async function dailySince(db: D1Database, sinceDay: string): Promise<DailyRow[]> {
  const { results } = await db
    .prepare(`SELECT monitor, day, ok, fail, degraded FROM daily WHERE day >= ? ORDER BY day ASC`)
    .bind(sinceDay)
    .all<DailyRow>();
  return results;
}

export async function openIncidents(db: D1Database): Promise<Map<string, Incident>> {
  const { results } = await db.prepare(`SELECT * FROM incidents WHERE resolved_at IS NULL`).all<Incident>();
  return new Map(results.map((i) => [i.monitor, i]));
}

export async function recentIncidents(db: D1Database, since: number, perMonitor: number): Promise<Incident[]> {
  const { results } = await db
    .prepare(
      `SELECT id, monitor, started_at, resolved_at, reason FROM (
         SELECT *, ROW_NUMBER() OVER (PARTITION BY monitor ORDER BY started_at DESC) AS n
         FROM incidents WHERE started_at >= ?
       ) WHERE n <= ? ORDER BY started_at DESC`,
    )
    .bind(since, perMonitor)
    .all<Incident>();
  return results;
}

/** No-op when an incident is already open — the partial unique index guards it. */
export function openIncident(db: D1Database, monitor: string, at: number, reason: string) {
  return db
    .prepare(
      `INSERT INTO incidents (monitor, started_at, reason) VALUES (?, ?, ?)
       ON CONFLICT (monitor) WHERE resolved_at IS NULL DO NOTHING`,
    )
    .bind(monitor, at, reason)
    .run();
}

export function resolveIncident(db: D1Database, monitor: string, at: number) {
  return db
    .prepare(`UPDATE incidents SET resolved_at = ? WHERE monitor = ? AND resolved_at IS NULL`)
    .bind(at, monitor)
    .run();
}

export async function getHeartbeat(db: D1Database, monitor: string): Promise<number | null> {
  const row = await db
    .prepare(`SELECT last_ping FROM heartbeats WHERE monitor = ?`)
    .bind(monitor)
    .first<{ last_ping: number }>();
  return row?.last_ping ?? null;
}

export async function getHeartbeats(db: D1Database): Promise<Map<string, number>> {
  const { results } = await db
    .prepare(`SELECT monitor, last_ping FROM heartbeats`)
    .all<{ monitor: string; last_ping: number }>();
  return new Map(results.map((r) => [r.monitor, r.last_ping]));
}

export function recordPing(db: D1Database, monitor: string, at: number) {
  return db
    .prepare(
      `INSERT INTO heartbeats (monitor, last_ping) VALUES (?, ?)
       ON CONFLICT (monitor) DO UPDATE SET last_ping = excluded.last_ping`,
    )
    .bind(monitor, at)
    .run();
}

/**
 * Whether wrangler's migration ledger contains `name`.
 *
 * Any failure answers false: the table does not exist until the first
 * `migrations apply`, and a database we cannot query is not one whose schema we
 * can vouch for. Both are states `/health` should report rather than claim to
 * be fine, so the error is logged and folded into the same answer.
 */
export async function migrationApplied(db: D1Database, name: string): Promise<boolean> {
  try {
    const row = await db.prepare(`SELECT 1 FROM d1_migrations WHERE name = ?`).bind(name).first();
    return row !== null;
  } catch (e) {
    console.error("cannot read d1_migrations:", (e as Error).message);
    return false;
  }
}

export function pruneDaily(db: D1Database, beforeDay: string) {
  return db.prepare(`DELETE FROM daily WHERE day < ?`).bind(beforeDay).run();
}
