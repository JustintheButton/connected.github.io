// Step 9: Wikidata facts about every answer article, so the proxy can send pairs that share a
// specific fact (both made in Maranello, both by Hayao Miyazaki, both red) or where one is a fact
// about the other (Pizza: country of origin Italy) to the judge, even when their Wikipedia
// articles do not link and their meanings are not close. See facts.mjs for how facts are grouped
// and weighed.
//   1. each article's Wikidata item, from Wikipedia (50 titles a request, shared Wikipedia pace)
//   2. the chosen properties of those items, and a year, from the Wikidata query service
//      (150 items a query, one query at a time)
// Saves to data/qids.json, data/facts.json and data/fact-labels.json as it goes; rerun to fetch
// only what is missing.
// Usage: node wiki/9-facts.mjs
import { join } from "node:path";
import { here, dataDir, readJson, writeJson, action, pool, sleep } from "./lib.mjs";
import { run } from "../bank/wikidata/fetch.mjs";
import { PROPS } from "./facts.mjs";

const qidFile = join(dataDir, "qids.json"), factFile = join(dataDir, "facts.json"), labelFile = join(dataDir, "fact-labels.json");
const titles = readJson(join(here, "titles.json"), {});
const all = [...new Set(Object.values(titles).map(t => t.title).filter(Boolean))];

// 1. Wikidata items.
const qids = readJson(qidFile, {});
const missing = all.filter(t => !(t in qids));
const batches = [];
for (let i = 0; i < missing.length; i += 50) batches.push(missing.slice(i, i + 50));
console.log(missing.length + " titles need a Wikidata item (" + batches.length + " requests)");
let done = 0;
await pool(batches, 2, async batch => {
  const res = await action({ action: "query", prop: "pageprops", ppprop: "wikibase_item", redirects: 1, titles: batch.join("|") });
  const q = (res && res.query) || {};
  const hop = new Map([...(q.normalized || []), ...(q.redirects || [])].map(r => [r.from, r.to]));
  const pages = new Map((q.pages || []).map(p => [p.title, p]));
  for (const t of batch) {
    let at = t;
    for (let i = 0; i < 3 && hop.has(at); i++) at = hop.get(at);
    const p = pages.get(at);
    qids[t] = (p && p.pageprops && p.pageprops.wikibase_item) || "";
  }
  if (++done % 50 === 0) { writeJson(qidFile, qids); console.log("items " + done + "/" + batches.length); }
});
writeJson(qidFile, qids);

// 2. Facts: { Q: { f: [[property, value Q], ...], y: year } } and labels of the values.
const facts = readJson(factFile, {}), labels = readJson(labelFile, {});
const items = [...new Set(Object.values(qids).filter(Boolean))].filter(q => !(q in facts));
const PER_QUERY = 150;
console.log(items.length + " items need facts (" + Math.ceil(items.length / PER_QUERY) + " queries of each kind)");
const props = Object.keys(PROPS).map(p => "wdt:" + p).join(" ");
for (let i = 0; i < items.length; i += PER_QUERY) {
  const part = items.slice(i, i + PER_QUERY), values = part.map(q => "wd:" + q).join(" ");
  const factQuery = `SELECT ?item ?prop ?v ?vLabel WHERE {
  VALUES ?item { ${values} }
  VALUES ?prop { ${props} }
  ?item ?prop ?v . FILTER(isIRI(?v))
  OPTIONAL { ?v rdfs:label ?vLabel . FILTER(LANG(?vLabel) = "en") }
}`;
  const yearQuery = `SELECT ?item (MIN(YEAR(?d)) AS ?y) WHERE {
  VALUES ?item { ${values} }
  VALUES ?dp { wdt:P571 wdt:P577 wdt:P569 wdt:P580 wdt:P585 }
  ?item ?dp ?d .
} GROUP BY ?item`;
  const a = await run(factQuery), b = await run(yearQuery);
  if (a.error || b.error) { console.log("query failed at " + i + ": " + (a.error || b.error)); await sleep(5000); continue; }
  for (const q of part) facts[q] = { f: [] };
  const id = iri => iri.replace("http://www.wikidata.org/entity/", "");
  for (const r of a.json.results.bindings) {
    const q = id(r.item.value), p = r.prop.value.replace("http://www.wikidata.org/prop/direct/", ""), v = id(r.v.value);
    if (!/^Q\d+$/.test(v)) continue;
    facts[q].f.push([p, v]);
    if (r.vLabel && !labels[v]) labels[v] = r.vLabel.value;
  }
  for (const r of b.json.results.bindings) if (r.y) facts[id(r.item.value)].y = Number(r.y.value);
  if ((i / PER_QUERY) % 10 === 9 || i + PER_QUERY >= items.length) { writeJson(factFile, facts); writeJson(labelFile, labels); console.log("facts " + Math.min(i + PER_QUERY, items.length) + "/" + items.length + " items"); }
  await sleep(500);
}
writeJson(factFile, facts); writeJson(labelFile, labels);
console.log("saved facts for " + Object.keys(facts).length + " items, " + Object.keys(labels).length + " value labels");
