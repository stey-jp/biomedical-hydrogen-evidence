-- Aggregate UTC counters only. Never store a caller identifier or input.
CREATE TABLE public_budget (
  scope TEXT PRIMARY KEY CHECK(scope IN ('api','mcp','health')),
  day TEXT NOT NULL,
  used INTEGER NOT NULL CHECK(used > 0)
) WITHOUT ROWID;
