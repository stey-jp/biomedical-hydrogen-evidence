import { build } from "esbuild";
import { copyFile, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, sep } from "node:path";

// Only publish the static site, never sibling exports or other generated data.
const source = "public";
const outdir = ".generated/public";
await rm(outdir, { recursive: true, force: true });
const staging = process.argv.includes("--staging");
const entryPoints = [];
for (const file of await readdir(source, { recursive: true })) {
  const path = join(source, file);
  const relative = file.split(sep).join("/");
  if (/^(?:js\/[a-z0-9-]+\.js|css\/[a-z0-9-]+\.css)$/u.test(relative)) {
    entryPoints.push(path);
  } else if (/^(?:_headers|favicon\.ico|[a-z]+\.html|icons\/(?:admin\/|public\/)?[a-z0-9-]+\.(?:ico|png|svg|webmanifest))$/u.test(relative)) {
    const target = join(outdir, file);
    await mkdir(dirname(target), { recursive: true });
    if (staging && file.endsWith(".html")) {
      const html = await readFile(path, "utf8");
      const page = file === "review.html"
        ? html.replace('id="environment" hidden', 'id="environment"')
        : html.replace('<header class="site-header">', '<p class="stage-notice"><b>STAGING</b>検証用環境・本番には反映されません</p>\n$&');
      await writeFile(target, page);
    } else {
      await copyFile(path, target);
    }
  }
}

// Keep module URLs stable for shared modules and modulepreload.
await build({ entryPoints, outbase: source, outdir, minify: true, format: "esm", charset: "utf8", target: "es2022" });
