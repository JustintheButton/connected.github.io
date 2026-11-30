// Runs each question's Wikidata query (specs.mjs) and saves the raw results to
// wiki/data/wikidata/<question>.json (not committed). Skips questions already fetched;
// pass --redo to fetch everything again, or question text fragments to fetch only those.
//   node bank/wikidata/fetch.mjs [--redo] ["fragment" ...]
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SPECS } from "./specs.mjs";
import { dataDir, sleep } from "../../wiki/lib.mjs";

const UA = "tile-connection-game-link-filter/1.0 (https://github.com/JustintheButton/connected.github.io) node/" + process.versions.node;
export const rawDir = join(dataDir, "wikidata");
export const rawFile = q => join(rawDir, q.replace(/^Name (a |an )?/, "").replace(/[^a-z0-9]+/gi, "-").toLowerCase() + ".json");

export function sparql(spec) {
  const inner = spec.pool || Math.ceil(spec.limit * 1.4);
  // A named subquery (WITH ... INCLUDE) is run first, so the English-article lookups below only
  // touch the few hundred items it keeps; a plain subquery let the optimizer start from all of them.
  return `SELECT ?item ?n ?article ?label ?desc (GROUP_CONCAT(DISTINCT ?alias; separator="|") AS ?aliases)
WITH { SELECT DISTINCT ?item ?n WHERE {
      ${spec.where}
      ?item wikibase:sitelinks ?n . FILTER(?n >= ${spec.min})
    } ORDER BY DESC(?n) LIMIT ${inner} } AS %items
WHERE {
  INCLUDE %items .
  ?article schema:about ?item ; schema:isPartOf <https://en.wikipedia.org/> .
  OPTIONAL { ?item rdfs:label ?label . FILTER(LANG(?label) = "en") }
  OPTIONAL { ?item schema:description ?desc . FILTER(LANG(?desc) = "en") }
  OPTIONAL { ?item skos:altLabel ?alias . FILTER(LANG(?alias) = "en") }
} GROUP BY ?item ?n ?article ?label ?desc ORDER BY DESC(?n)`;
}

export async function run(query) {
  for (let attempt = 1; ; attempt++) {
    const t0 = Date.now();
    let res, text;
    try {
      res = await fetch("https://query.wikidata.org/sparql", {
        method: "POST",
        headers: { "User-Agent": UA, "Accept": "application/sparql-results+json", "Content-Type": "application/x-www-form-urlencoded", "Accept-Encoding": "gzip" },
        body: new URLSearchParams({ query }),
        signal: AbortSignal.timeout(75000), // the service gives up at 60 s
      });
      text = await res.text();
    } catch (e) { res = { status: 0 }; text = String(e); }
    const ms = Date.now() - t0;
    if (res.status === 200) return { ms, json: JSON.parse(text) };
    const timedOut = res.status === 504 || /TimeoutException|upstream request timeout/.test(text);
    if (!timedOut && (res.status === 429 || res.status >= 500 || res.status === 0)) {
      if (attempt >= 4) return { ms, error: res.status + " " + text.slice(0, 200) };
      const wait = Number(res.headers?.get?.("retry-after")) * 1000 || 15000 * attempt;
      console.log(`   ${res.status}, waiting ${Math.round(wait / 1000)} s`);
      await sleep(wait);
      continue;
    }
    return { ms, error: res.status + " " + (timedOut ? "timeout" : text.slice(0, 300).replace(/\s+/g, " ")) };
  }
}

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop());
if (isMain) {
  mkdirSync(rawDir, { recursive: true });
  const args = process.argv.slice(2);
  const redo = args.includes("--redo");
  const only = args.filter(a => a !== "--redo").map(a => a.toLowerCase());
  const todo = Object.keys(SPECS).filter(q => (only.length ? only.some(f => q.toLowerCase().includes(f)) : true) && (redo || only.length || !existsSync(rawFile(q))));
  console.log(todo.length + " queries to run");
  let failed = 0;
  for (const q of todo) {
    const spec = SPECS[q];
    const { ms, json, error } = await run(sparql(spec));
    if (error) {
      failed++;
      console.log(`FAIL ${q} (${(ms / 1000).toFixed(1)} s): ${error}`);
    } else {
      const rows = json.results.bindings.map(b => ({
        qid: b.item.value.split("/").pop(),
        n: Number(b.n.value),
        title: decodeURIComponent(b.article.value.split("/wiki/")[1]).replace(/_/g, " "),
        label: b.label?.value || "",
        desc: b.desc?.value || "",
        aliases: b.aliases?.value ? b.aliases.value.split("|") : [],
      }));
      writeFileSync(rawFile(q), JSON.stringify({ question: q, ms, rows }) + "\n");
      console.log(`ok   ${q}: ${rows.length} rows (${(ms / 1000).toFixed(1)} s)` + (rows.length ? ` top: ${rows.slice(0, 5).map(r => r.label).join(", ")}` : ""));
    }
    await sleep(Math.max(1500, ms / 2)); // stay well inside the query service's 60 s of query time per minute
  }
  console.log(`done, ${failed} failed`);
}
