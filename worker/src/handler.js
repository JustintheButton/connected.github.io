// The scoring proxy's request handling. No Claude code here: the judge is passed in,
// so this file can be tested without an API key (see ../test.mjs).
import { JUDGE_VERSION, BATCH_SIZE, TILES, bandOf, normTile, pairKey, readVerdicts } from "./generated.js";
import { makeLinkFilter } from "./linkfilter.js";

// The link filter reads its data from the Worker's static files (env.ASSETS, built by
// wiki/4-assets.mjs). Set up once per isolate; if the data is missing, every pair is judged.
let assetFilter = null;
function filterFrom(env) {
  if (!env.ASSETS) return Promise.resolve(null);
  if (!assetFilter) {
    const read = async path => {
      const r = await env.ASSETS.fetch(new Request("https://linkdata.invalid/" + path));
      return r.ok ? new Uint8Array(await r.arrayBuffer()) : null;
    };
    assetFilter = makeLinkFilter(read).catch(() => null).then(f => { if (!f) assetFilter = null; return f; });
  }
  return assetFilter;
}

const MAX_PAIRS = 60;        // one game needs 15
const MAX_BODY_CHARS = 20000;

// What the judge throws: `code` goes to the page, `status` is the HTTP status.
export class JudgeError extends Error {
  constructor(code, status) { super(code); this.code = code; this.status = status; }
}

function reply(body, status, headers) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });
}

// Only the sites listed in ALLOWED_ORIGINS may call the proxy from a browser.
function corsFor(request, env) {
  const origin = request.headers.get("Origin") || "";
  const allowed = String(env.ALLOWED_ORIGINS || "").split(",").map(s => s.trim()).filter(Boolean);
  const any = allowed.includes("*");
  const ok = any || (origin !== "" && allowed.includes(origin));
  return {
    ok,
    headers: {
      "Access-Control-Allow-Origin": ok ? (any ? "*" : origin) : "null",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "content-type",
      "Access-Control-Max-Age": "86400",
      "Vary": "Origin",
    },
  };
}

// Cache keys carry the rules version and the proxy's own CACHE_VERSION, which is raised
// whenever the judge model or its instructions change so old scores are not reused.
const cacheKey = (env, key) => "v" + JUDGE_VERSION + "." + (env.CACHE_VERSION || "1") + ":" + key;

/**
 * POST /score  {pairs: [{a, b}, ...]}
 *   -> {results: [{a, b, band, score, reason, cached}], missing: [{a, b}]}
 *
 * Tiles must be answers from the game's bank: anything else is refused, so the proxy
 * cannot be used to send arbitrary text to Claude. Scores are cached for everyone by the
 * normalized, sorted pair, and a pair's first score is the one that is kept.
 *
 * `judge(pairs)` takes [{a, b}] of bank spellings and resolves with the model's array of
 * {a, b, band, score, reason}, or throws a JudgeError.
 *
 * `links` is the Wikipedia link filter (linkfilter.js): pairs whose articles are not related are
 * answered at once with a low score (0 to 14) and `filtered: true`, and never reach the cache, the
 * daily ceiling or the judge. Left out, it is read from env.ASSETS. Pass null to judge every
 * pair; LINK_FILTER = "0" in the environment does the same.
 */
export async function handle(request, env, judge, links) {
  const cors = corsFor(request, env);
  const url = new URL(request.url);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors.headers });
  const filter = env.LINK_FILTER === "0" ? null : links !== undefined ? links : await filterFrom(env);
  if (request.method === "GET" && url.pathname === "/") return reply({ ok: true, judgeVersion: JUDGE_VERSION, tiles: TILES.size, linkFilter: filter ? filter.info : null }, 200, cors.headers);
  if (request.method !== "POST" || url.pathname !== "/score") return reply({ error: "not_found" }, 404, cors.headers);
  if (!cors.ok) return reply({ error: "forbidden_origin" }, 403, cors.headers);

  let body = null;
  try {
    const text = await request.text();
    if (text.length <= MAX_BODY_CHARS) body = JSON.parse(text);
  } catch (e) { body = null; }
  const asked = body && Array.isArray(body.pairs) ? body.pairs : null;
  if (!asked || asked.length < 1 || asked.length > MAX_PAIRS) return reply({ error: "bad_request" }, 400, cors.headers);

  // Resolve every tile to its bank spelling; refuse anything that is not in the bank.
  const pairs = new Map(); // key -> {a, b, key} with a, b as bank spellings, sorted by normalized name
  for (const p of asked) {
    if (!p || typeof p.a !== "string" || typeof p.b !== "string" || p.a.length > 80 || p.b.length > 80) return reply({ error: "bad_request" }, 400, cors.headers);
    const na = normTile(p.a), nb = normTile(p.b);
    if (!TILES.has(na) || !TILES.has(nb)) return reply({ error: "unknown_tile", tile: TILES.has(na) ? p.b : p.a }, 400, cors.headers);
    if (na === nb) return reply({ error: "bad_request" }, 400, cors.headers);
    const key = pairKey(na, nb);
    const [x, y] = na < nb ? [na, nb] : [nb, na];
    if (!pairs.has(key)) pairs.set(key, { a: TILES.get(x), b: TILES.get(y), key });
  }

  // Pairs whose Wikipedia articles are not related need no cache lookup and no judge.
  const scored = new Map(); // key -> {s, r, cached, filtered}
  if (filter) await Promise.all([...pairs.values()].map(async p => {
    const c = await filter.check(normTile(p.a), normTile(p.b), p.a, p.b).catch(() => null);
    if (c && !c.related) scored.set(p.key, { s: c.score, r: c.reason, cached: false, filtered: true });
    else if (c && c.facts) p.facts = c.facts; // Wikidata facts tying the two, shown to the judge as hints
  }));

  // Then the shared cache.
  await Promise.all([...pairs.values()].filter(p => !scored.has(p.key)).map(async p => {
    const hit = await env.SCORES.get(cacheKey(env, p.key), "json");
    if (hit && Number.isInteger(hit.s) && hit.s >= 0 && hit.s <= 100) scored.set(p.key, { s: hit.s, r: String(hit.r || ""), cached: true });
  }));

  const need = [...pairs.values()].filter(p => !scored.has(p.key));
  let failure = null;
  if (need.length) {
    // A daily ceiling on newly judged pairs keeps the API bill bounded.
    const day = "spend:" + new Date().toISOString().slice(0, 10);
    const limit = Number(env.DAILY_NEW_PAIRS || 900);
    const used = Number(await env.SCORES.get(day)) || 0;
    if (used + need.length > limit) failure = new JudgeError("daily_limit", 429);
    let judged = 0;
    for (let i = 0; i < need.length && !failure; i += BATCH_SIZE) {
      const chunk = need.slice(i, i + BATCH_SIZE);
      let raw;
      try { raw = await judge(chunk.map(p => ({ a: p.a, b: p.b, ...(p.facts ? { facts: p.facts } : {}) }))); }
      catch (e) { failure = e instanceof JudgeError ? e : new JudgeError("judge_failed", 502); break; }
      // readVerdicts wants the page's pair shape: {a: {label}, b: {label}, key}.
      const got = readVerdicts(raw, chunk.map(p => ({ a: { label: p.a }, b: { label: p.b }, key: p.key })));
      const writes = [];
      for (const [key, v] of got) {
        scored.set(key, { s: v.s, r: v.r, cached: false });
        // A failed cache write (for example the plan's daily write limit) must not lose the score.
        writes.push(env.SCORES.put(cacheKey(env, key), JSON.stringify({ s: v.s, r: v.r, t: Date.now() })).catch(e => console.error("cache write failed", e)));
      }
      judged += got.size;
      await Promise.all(writes);
    }
    if (judged) await env.SCORES.put(day, String(used + judged), { expirationTtl: 3 * 86400 }).catch(e => console.error("spend counter write failed", e));
  }

  const results = [], missing = [];
  for (const p of pairs.values()) {
    const v = scored.get(p.key);
    if (v) results.push({ a: p.a, b: p.b, band: bandOf(v.s).id, score: v.s, reason: v.r, cached: v.cached, ...(v.filtered ? { filtered: true } : {}) });
    else missing.push({ a: p.a, b: p.b });
  }
  // JUDGE_DEBUG = "1" adds the raw reason for a judge failure to the response, for diagnosing a new model.
  const debug = failure && env.JUDGE_DEBUG === "1" && failure.detail ? { detail: failure.detail } : {};
  if (failure && !results.length) return reply({ error: failure.code, ...debug }, failure.status, cors.headers);
  return reply(failure ? { results, missing, error: failure.code } : { results, missing }, 200, cors.headers);
}
