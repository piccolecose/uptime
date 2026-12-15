-- One row per monitor holding its latest result and the short window of recent
-- results the alarm rules read. Replaces the per-check `samples` table: a check
-- now costs one row written here instead of three, and nothing needs pruning.
-- WITHOUT ROWID keeps the primary key as the table itself, so there is no
-- second index entry to bill on every write.
CREATE TABLE monitor_state (
  monitor  TEXT    PRIMARY KEY,
  ts       INTEGER NOT NULL,          -- unix seconds of the latest check
  ok       INTEGER NOT NULL,          -- 0 | 1
  degraded INTEGER NOT NULL DEFAULT 0,
  error    TEXT,
  recent   TEXT    NOT NULL           -- JSON [[ts, ok, degraded], ...], newest first
) WITHOUT ROWID;

DROP TABLE IF EXISTS samples;
