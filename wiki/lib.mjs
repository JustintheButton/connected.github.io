// Shared helpers for building the Wikipedia link filter (see README "Wikipedia link filter").
// Nothing here runs in the game or the proxy; these scripts produce worker/src/linkfilter.js.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const here = dirname(fileURLToPath(import.meta.url));
export const root = join(here, "..");
export const dataDir = join(here, "data"); // large downloads, not committed
mkdirSync(dataDir, { recursive: true });

export const readJson = (path, fallback) => (existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : fallback);
export const writeJson = (path, value, pretty) => writeFileSync(path, JSON.stringify(value, null, pretty ? 1 : 0) + "\n");
export const sleep = ms => new Promise(r => setTimeout(r, ms));

// Downloaded article links (2-links.mjs): one {"t": title, "l": [linked titles]} per line.
export const linksFile = join(dataDir, "links.ndjson");
export function loadLinks() {
  const links = new Map();
  if (existsSync(linksFile)) for (const line of readFileSync(linksFile, "utf8").split("\n")) {
    if (!line) continue;
    try { const { t, l } = JSON.parse(line); links.set(t, l); } catch { /* a line cut short by a stopped run */ }
  }
  return links;
}

// The game's own bank and helpers, read straight from src/game.html.
export async function loadGame() {
  const src = readFileSync(join(root, "src/game.html"), "utf8");
  const cut = n => src.slice(src.indexOf("/* " + n + "-START */"), src.indexOf("/* " + n + "-END */"));
  const file = join(dataDir, "game-bank.mjs");
  writeFileSync(file, cut("SETTINGS") + "\n" + cut("BANK") + "\n" + cut("PURE") + "\nexport { ANSWER_BANK, QUESTION_BANK, EASY_QUESTIONS, normTile, pairKey };\n");
  return import(pathToFileURL(file).href + "?t=" + Date.now());
}

// Every tile in the bank, once per normalized name. A name listed under two questions keeps the
// first question's kind, the same rule the proxy uses when it tells the judge what a tile is.
export async function loadTiles() {
  const game = await loadGame();
  const byKey = new Map();
  for (const [q, bank] of Object.entries(game.ANSWER_BANK)) {
    const kind = q.replace(/^Name\s+/i, "");
    for (const line of bank.answers) {
      const name = line.split("|")[0], key = game.normTile(name);
      if (!byKey.has(key)) byKey.set(key, { key, name, kind, questions: [q] });
      else if (!byKey.get(key).questions.includes(q)) byKey.get(key).questions.push(q);
    }
  }
  return { tiles: [...byKey.values()], game };
}

// Wikipedia's REST API. Wikimedia's rules (wikitech.wikimedia.org/wiki/Robot_policy and
// mediawiki.org/wiki/Wikimedia_APIs/Rate_limits): a User-Agent with contact details raises the
// limit from 10 to 200 requests a minute; at most 3 requests at a time; gzip. Every request takes
// the next slot on one shared clock (GAP apart, so under 200 a minute), the scripts run 2 at a
// time, and a 429 or 5xx pauses everyone for as long as Wikipedia asks.
const UA = "tile-connection-game-link-filter/1.0 (https://github.com/JustintheButton/connected.github.io) node/" + process.versions.node;
const GAP = 320;
let nextAt = 0;
async function slot() {
  const now = Date.now(), at = Math.max(now, nextAt);
  nextAt = at + GAP;
  if (at > now) await sleep(at - now);
}
export const rest = (path, opts) => get("https://en.wikipedia.org/api/rest_v1/" + path, opts);
// The Action API (api.php), e.g. action({ action: "query", titles: "A|B", redirects: 1 }).
export const action = params => get("https://en.wikipedia.org/w/api.php?" + new URLSearchParams({ format: "json", formatversion: "2", ...params }));
async function get(url, { json = true } = {}) {
  const path = url.replace(/^https:\/\/[^/]+\//, "").slice(0, 120);
  for (let attempt = 0; ; attempt++) {
    await slot();
    let res;
    try { res = await fetch(url, { headers: { "User-Agent": UA, "Accept": json ? "application/json" : "text/html", "Accept-Encoding": "gzip" } }); }
    catch (e) { if (attempt > 5) throw e; await sleep(3000 * (attempt + 1)); continue; }
    if (res.status === 404) return null;
    if (res.status === 429 || res.status >= 500) {
      if (attempt > 8) throw new Error("gave up after repeated " + res.status + " for " + path);
      const pause = Math.max((Number(res.headers.get("retry-after")) || 0) * 1000, Math.min(120000, 5000 * 2 ** attempt));
      nextAt = Math.max(nextAt, Date.now() + pause);
      console.log("[" + res.status + ", pausing " + Math.round(pause / 1000) + "s at " + path + "]");
      continue;
    }
    if (!res.ok) throw new Error(res.status + " for " + path);
    return json ? res.json() : res.text();
  }
}

export const pagePath = title => encodeURIComponent(title.replace(/ /g, "_"));

// Run fn over items with a few requests in flight at once.
export async function pool(items, size, fn) {
  let next = 0;
  await Promise.all(Array.from({ length: size }, async () => { while (next < items.length) { const i = next++; await fn(items[i], i); } }));
}
