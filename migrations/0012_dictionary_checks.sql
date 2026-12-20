CREATE TABLE dictionary_checks (
  source TEXT PRIMARY KEY,
  state TEXT NOT NULL CHECK(state IN ('current','review','unknown')),
  checked_at TEXT NOT NULL
);
