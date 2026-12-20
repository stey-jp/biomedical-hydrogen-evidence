import { readFileSync, readdirSync } from "node:fs";

// Run the real schema and triggers on CI (Node 22). The project also supports Node 20.
const sqlite = await import("node:sqlite").catch(() => null);
export const hasSQLite = Boolean(sqlite);

export function testDatabase(t) {
  const db = new sqlite.DatabaseSync(":memory:");
  t.after(() => db.close());
  for (const file of readdirSync("migrations").filter(f => f.endsWith(".sql")).sort()) {
    db.exec(readFileSync("migrations/" + file, "utf8"));
  }
  const binding = {
    prepare(sql) {
      const statement = db.prepare(sql);
      let args = [];
      return {
        bind(...values) { args = values; return this; },
        first() { return statement.get(...args); },
        all() { return { results: statement.all(...args) }; },
      };
    },
    batch(statements) { return statements.map(s => s.all()); },
  };
  return { db, binding };
}
