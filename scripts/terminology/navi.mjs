// Isolated loopback server. No production bindings, remote writes or persistent fixtures.
import { createServer } from "node:http";
import { Readable } from "node:stream";
import { writeFileSync } from "node:fs";
import { harness, requests } from "../../fixtures/navi/harness.mjs";
import { handleRequest } from "../../src/index.js";

const { env, request } = harness();
if (process.argv.includes("--examples")) {
  const examples = {};
  for (const [name, input] of Object.entries(requests)) {
    const { status, body } = await request("/api/v1/search", input);
    examples[name] = { status, body };
  }
  for (const name of ["suggest", "normalize"]) {
    const { status, body } = await request("/api/v1/" + name, requests.direct);
    examples[name] = { status, body };
  }
  writeFileSync("fixtures/navi/responses.json", JSON.stringify(examples, null, 2) + "\n");
} else {
  createServer(async (req, res) => {
    try {
      if (!/^127\.0\.0\.1:8793$|^localhost:8793$/u.test(req.headers.host)) {
        res.writeHead(403).end();
        return;
      }
      const input = new Request(new URL(req.url, "http://127.0.0.1:8793"), {
        method: req.method,
        headers: req.headers,
        ...(req.method === "POST" ? { duplex: "half", body: Readable.toWeb(req) } : {}),
      });
      const result = await handleRequest(input, env);
      res.writeHead(result.status, {
        ...Object.fromEntries(result.headers),
        "x-synthetic-test-only": "true",
      });
      res.end(Buffer.from(await result.arrayBuffer()));
    } catch {
      res.writeHead(503).end();
    }
  }).listen(8793, "127.0.0.1", () => console.log("Synthetic test only http://127.0.0.1:8793"));
}
