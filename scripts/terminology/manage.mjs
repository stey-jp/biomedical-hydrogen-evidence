import { spawnSync } from "node:child_process";
import { readFileSync, appendFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { build, hash, read } from "./build.mjs";
import { stage, activate, validate, reindex } from "./sql.mjs";

const [cmd, arg] = process.argv.slice(2);
const root = ".generated/terminology";
mkdirSync(root, { recursive: true });
const write = (name, x) => writeFileSync(root + "/" + name, JSON.stringify(x, null, 2) + "\n");
const previous = existsSync(root + "/applied.json") ? read(root + "/applied.json") : null;
function execute(file) {
  const result = spawnSync(
    "node_modules/.bin/wrangler",
    ["d1", "execute", "biomedical-hydrogen-evidence", "--local", "--file=" + root + "/" + file],
    { stdio: ["ignore", "ignore", "inherit"] },
  );
  assert.equal(result.status, 0, "D1 failed at " + file);
}
if (cmd === "restore") {
  assert(arg, "specify a validated version");
  writeFileSync(root + "/restore.sql", activate(arg));
  execute("restore.sql");
  write("applied.json", read(root + "/" + arg + ".json"));
} else {
  const external = arg === "--project-only" ? {} : read(".generated/sources/external.json");
  if (external.files) {
    assert.deepEqual(external.files, read("config/terminology/lock.json").files);
    for (const [key, count] of Object.entries(read("config/terminology/lock.json").counts))
      assert.equal(external[key].length, count);
  }
  const m = build(undefined, external);
  const { version, stats, snapshot } = m;
  const old = previous?.snapshot ?? {};
  const diff = {
    added: Object.keys(snapshot).filter((k) => !old[k]),
    removed: Object.keys(old).filter((k) => !snapshot[k]),
    changed: Object.keys(old).filter((k) => snapshot[k] && snapshot[k] !== old[k]),
  };
  console.log({
    version,
    stats,
    changes: Object.fromEntries(Object.entries(diff).map(([k, v]) => [k, v.length])),
  });
  write("diff.json", diff);
  write("review.json", m.review);
  write("retired.json", external.retired ?? {});
  write(version + ".json", { version, stats, snapshot, sources: m.ledger });
  if (previous) {
    for (const [key, n] of Object.entries(previous.stats.counts))
      assert(stats.counts[key] >= 0.9 * n, "unexpected decline: " + key);
    assert(
      stats.matched >= previous.stats.matched * 0.9 && diff.removed.length <= Object.keys(old).length * 0.1,
      "excessive removals",
    );
  }
  if (cmd === "plan") {
    const files = [];
    let size = 0;
    for (const sql of stage(m)) {
      if (!size || size > 4_000_000) {
        files.push(version + "-" + files.length + ".sql");
        writeFileSync(root + "/" + files.at(-1), "");
        size = 0;
      }
      appendFileSync(root + "/" + files.at(-1), sql);
      size += Buffer.byteLength(sql);
    }
    for (const [name, sql] of Object.entries({
      index: reindex(m),
      validate: validate(m),
      activate: activate(version),
    })) {
      files.push(version + "-" + name + ".sql");
      writeFileSync(root + "/" + files.at(-1), sql);
    }
    const checksums = files.map((file) => hash(readFileSync(root + "/" + file, "utf8")));
    write("plan.json", { version, files, checksums });
  } else if (cmd === "apply") {
    const plan = read(root + "/plan.json");
    assert.equal(plan.version, version);
    assert.deepEqual(
      plan.checksums,
      plan.files.map((file) => hash(readFileSync(root + "/" + file, "utf8"))),
    );
    for (const file of plan.files) execute(file);
    write("applied.json", read(root + "/" + version + ".json"));
  } else assert.equal(cmd, "diff");
}
