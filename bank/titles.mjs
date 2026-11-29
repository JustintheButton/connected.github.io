// Checks Wikipedia article titles 50 at a time: follows redirects and flags titles that are
// missing, disambiguation pages or lists. Results are cached in wiki/data/title-check.json.
//   node bank/titles.mjs            checks every hand-written batch and prints the problems
import { join } from "node:path";
import { readdirSync, readFileSync } from "node:fs";
import { action, dataDir, readJson, writeJson, here as wikiDir } from "../wiki/lib.mjs";

const cacheFile = join(dataDir, "title-check.json");

// title -> { title: final article title, missing?, disambig?, list? }
export async function checkTitles(titles) {
  const cache = readJson(cacheFile, {});
  const todo = [...new Set(titles)].filter(t => t && !cache[t]);
  for (let i = 0; i < todo.length; i += 50) {
    const batch = todo.slice(i, i + 50);
    const r = await action({ action: "query", titles: batch.join("|"), redirects: "1", prop: "pageprops", ppprop: "disambiguation" });
    const q = r.query || {};
    const norm = new Map((q.normalized || []).map(x => [x.from, x.to]));
    const redir = new Map((q.redirects || []).map(x => [x.from, x.to]));
    const pages = new Map((q.pages || []).map(p => [p.title, p]));
    for (const t of batch) {
      let to = norm.get(t) || t;
      for (let hops = 0; redir.has(to) && hops < 3; hops++) to = redir.get(to);
      const p = pages.get(to);
      cache[t] = !p || p.missing || p.invalid ? { title: to, missing: true }
        : { title: p.title, ...(p.pageprops && "disambiguation" in p.pageprops ? { disambig: true } : {}), ...(/^(List|Lists|Index|Outline) of /.test(p.title) ? { list: true } : {}) };
    }
    if ((i / 50) % 20 === 19) writeJson(cacheFile, cache);
  }
  writeJson(cacheFile, cache);
  return Object.fromEntries([...new Set(titles)].map(t => [t, cache[t]]));
}

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop());
if (isMain) {
  const handDir = join(wikiDir, "..", "bank", "hand");
  const files = readdirSync(handDir).filter(f => /^batch-\d+\.json$/.test(f));
  const items = [];
  for (const f of files) for (const [q, b] of Object.entries(JSON.parse(readFileSync(join(handDir, f), "utf8")))) for (const a of b.answers) if (a.wiki) items.push({ f, q, a }); // null: no article on purpose
  const res = await checkTitles(items.map(x => x.a.wiki));
  const bad = items.filter(x => { const r = res[x.a.wiki]; return r.missing || r.disambig || r.list; });
  for (const x of bad) { const r = res[x.a.wiki]; console.log([x.f, x.q, x.a.name, x.a.wiki, r.missing ? "MISSING" : r.disambig ? "DISAMBIG" : "LIST"].join("\t")); }
  console.log(`${items.length} answers, ${bad.length} with a bad title (${bad.filter(x => res[x.a.wiki].missing).length} missing, ${bad.filter(x => res[x.a.wiki].disambig).length} disambiguation, ${bad.filter(x => res[x.a.wiki].list).length} lists)`);
}
