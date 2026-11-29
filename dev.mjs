#!/usr/bin/env node
// Runs the GitHub site and the scoring proxy together on this computer, for trying changes.
//
//   node build.mjs && node dev.mjs          then open http://localhost:4173
//
// Without an API key the judge is a stand-in that makes up scores (every reason says so).
// With ANTHROPIC_API_KEY set in the environment, and `npm install` run in worker/, it is the real judge.
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { handle } from "./worker/src/handler.js";

const root = dirname(fileURLToPath(import.meta.url));
const portFlag = process.argv.indexOf("--port");
const port = Number((portFlag >= 0 && process.argv[portFlag + 1]) || process.env.PORT || 4173);
const origin = "http://localhost:" + port;

const store = new Map();
const env = {
  ALLOWED_ORIGINS: origin,
  ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
  SCORES: {
    async get(key, type) { const v = store.get(key); return v == null ? null : type === "json" ? JSON.parse(v) : v; },
    async put(key, value) { store.set(key, value); },
  },
};

function standIn(pairs) {
  return pairs.map(p => {
    let h = 7;
    for (const ch of p.a + "|" + p.b) h = (h * 31 + ch.codePointAt(0)) % 9973;
    const score = h % 101;
    const band = score >= 90 ? "90-100" : score >= 70 ? "70-89" : score >= 40 ? "40-69" : score >= 15 ? "15-39" : "0-14";
    return { a: p.a, b: p.b, band, score, reason: "Stand-in score for local testing, not a real judgment." };
  });
}
let judge = async pairs => standIn(pairs);
if (env.ANTHROPIC_API_KEY) {
  const { createJudge } = await import("./worker/src/judge.js");
  judge = createJudge(env);
}

createServer(async (req, res) => {
  try {
    if (req.method === "GET" && (req.url === "/" || req.url === "/index.html")) {
      const page = readFileSync(join(root, "index.html"), "utf8")
        .replace(/const JUDGE_ENDPOINT = "[^"]*";/, 'const JUDGE_ENDPOINT = "' + origin + '";');
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
      res.end(page);
      return;
    }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
    const body = req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS" ? undefined : Buffer.concat(chunks);
    const out = await handle(new Request(origin + req.url, { method: req.method, headers, body }), env, judge);
    res.writeHead(out.status, Object.fromEntries(out.headers));
    res.end(Buffer.from(await out.arrayBuffer()));
  } catch (e) {
    console.error(e);
    res.writeHead(500, { "content-type": "application/json" });
    res.end('{"error":"dev_server_error"}');
  }
}).listen(port, () => console.log("Game and " + (env.ANTHROPIC_API_KEY ? "real" : "stand-in") + " judge at " + origin));
