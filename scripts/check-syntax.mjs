import { execFile } from "node:child_process";
import { readdirSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const roots = ["src", "public/js", "scripts", "test", "fixtures"];
const files = roots.flatMap(root => readdirSync(root, { recursive: true })
  .filter(name => /\.m?js$/u.test(name))
  .map(name => join(root, name)));

const run = promisify(execFile);
const queue = files.values();
async function checkFiles() {
  for (const file of queue) await run(process.execPath, ["--check", file]);
}

await Promise.all(Array.from({ length: Math.min(availableParallelism(), 4) }, checkFiles));
console.log(`Syntax check passed for ${files.length} JavaScript files.`);
