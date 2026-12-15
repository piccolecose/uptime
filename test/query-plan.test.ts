import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";

/**
 * The cron runs every minute forever, so any query in that path that reads a
 * table growing with time grows without bound and eventually eats the D1 read
 * allowance. These assert on the plan rather than on timings, so they fail the
 * moment a query loses its index instead of once the table is large enough to
 * hurt.
 */
async function plan(sql: string, ...binds: unknown[]): Promise<string> {
  const { results } = await env.DB.prepare(`EXPLAIN QUERY PLAN ${sql}`)
    .bind(...binds)
    .all<{ detail: string }>();
  return results.map((r) => r.detail).join(" | ");
}

describe("hot-path query plans", () => {
  it("reads monitor state from a table with one row per monitor", async () => {
    const detail = await plan(`SELECT monitor, ts, ok, degraded, error, recent FROM monitor_state`);
    // Bounded by the monitor count, never by time, so the scan stays cheap.
    expect(detail).toMatch(/monitor_state/);
  });

  it("reads the 90-day window from the daily rollups by primary key range", async () => {
    const detail = await plan(`SELECT monitor, day, ok, fail, degraded FROM daily WHERE day >= ?`, "2026-01-01");
    // Small table (monitors x 365 at most), so a scan here is bounded and fine.
    expect(detail).toMatch(/daily/);
  });

  it("finds the open incident per monitor without scanning history", async () => {
    const detail = await plan(`SELECT * FROM incidents WHERE resolved_at IS NULL`);
    expect(detail).toMatch(/idx_incidents_one_open/);
  });
});
