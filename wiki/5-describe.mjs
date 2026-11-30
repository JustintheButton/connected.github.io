// Step 5: fetch each answer article's Wikipedia short description ("1947 children's book by Margaret
// Wise Brown"), which 6-embed.mjs adds to the text it embeds so a name like "Jaguar" is read as the
// right thing. 50 titles a request through the Action API, at the shared Wikipedia pace (lib.mjs).
// Saves to data/descriptions.json as it goes; rerun to fetch only what is missing.
// Usage: node wiki/5-describe.mjs
import { join } from "node:path";
import { here, dataDir, readJson, writeJson, action, pool } from "./lib.mjs";

const file = join(dataDir, "descriptions.json");
const have = readJson(file, {});
const titles = readJson(join(here, "titles.json"), {});
const wanted = [...new Set(Object.values(titles).map(t => t.title).filter(Boolean))].filter(t => !(t in have));
const batches = [];
for (let i = 0; i < wanted.length; i += 50) batches.push(wanted.slice(i, i + 50));
console.log(wanted.length + " titles to describe in " + batches.length + " requests, " + Object.keys(have).length + " already saved");

let done = 0;
await pool(batches, 2, async batch => {
  const res = await action({ action: "query", prop: "description", redirects: 1, titles: batch.join("|") });
  const q = (res && res.query) || {};
  // Follow the request's spelling through normalization and redirects to the page it landed on.
  const hop = new Map([...(q.normalized || []), ...(q.redirects || [])].map(r => [r.from, r.to]));
  const pages = new Map((q.pages || []).map(p => [p.title, p]));
  for (const t of batch) {
    let at = t;
    for (let i = 0; i < 3 && hop.has(at); i++) at = hop.get(at);
    const p = pages.get(at);
    have[t] = p && !p.missing && p.description ? p.description : "";
  }
  if (++done % 50 === 0) { writeJson(file, have); console.log(done + "/" + batches.length); }
});
writeJson(file, have);
const empty = Object.values(have).filter(d => !d).length;
console.log("saved " + Object.keys(have).length + " descriptions (" + empty + " articles have none)");
