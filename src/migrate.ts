import init from "../migrations/0001_init.sql";
import pruneIndex from "../migrations/0002_prune_index.sql";
import monitorState from "../migrations/0003_monitor_state.sql";

/** Oldest first. test/migrations.test.ts fails if this drifts from migrations/. */
export const MIGRATIONS: { name: string; sql: string }[] = [
  { name: "0001_init.sql", sql: init },
  { name: "0002_prune_index.sql", sql: pruneIndex },
  { name: "0003_monitor_state.sql", sql: monitorState },
];

/** wrangler's own ledger, so a database it migrated is recognised as up to date. */
const LEDGER = `CREATE TABLE IF NOT EXISTS d1_migrations(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT UNIQUE,
  applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
)`;

/** A migration must not put `;` or `--` inside a string literal. */
export function statements(sql: string): string[] {
  return sql
    .replace(/--.*$/gm, "")
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean);
}

async function appliedNames(db: D1Database): Promise<Set<string>> {
  const [, rows] = await db.batch<{ name: string }>([db.prepare(LEDGER), db.prepare(`SELECT name FROM d1_migrations`)]);
  return new Set(rows!.results.map((r) => r.name));
}

/**
 * Each migration and its ledger row run as one batch, which is a transaction.
 * When two isolates race, the loser's batch fails and rolls back; that is only
 * an error if the migration is still missing afterwards.
 */
export async function migrate(db: D1Database): Promise<void> {
  const applied = await appliedNames(db);
  for (const m of MIGRATIONS) {
    if (applied.has(m.name)) continue;
    try {
      await db.batch([
        ...statements(m.sql).map((s) => db.prepare(s)),
        db.prepare(`INSERT INTO d1_migrations (name) VALUES (?)`).bind(m.name),
      ]);
    } catch (e) {
      if (!(await appliedNames(db)).has(m.name)) throw e;
    }
  }
}
