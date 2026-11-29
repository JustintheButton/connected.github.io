// Step 2: download each mapped article's outgoing links to other articles.
// Uses the article's HTML from Wikipedia's REST API (cached, so it is fast and not throttled the
// way the query API is) and keeps the links Wikipedia marks as article links. Resumable: rerun
// to fetch only articles not yet in data/links.json. Usage: node wiki/2-links.mjs
import { join } from "node:path";
import { here, dataDir, readJson, writeJson, rest, pagePath, pool } from "./lib.mjs";

const NOT_ARTICLES = /^(file|image|category|template|template talk|help|wikipedia|portal|special|talk|user|user talk|module|mediawiki|draft|media|book|timedtext|gadget|wp|wikt|wiktionary):/i;

// Attribute values in the HTML escape &, quotes and angle brackets.
export const unescapeHtml = s => s.replace(/&(amp|quot|#39|#x27|lt|gt);/g, (_, e) => ({ amp: "&", quot: '"', "#39": "'", "#x27": "'", lt: "<", gt: ">" })[e]);

export function articleLinks(html, self) {
  const links = new Set();
  for (const m of html.matchAll(/<a\b[^>]*>/g)) {
    const tag = m[0];
    if (!/\brel="mw:WikiLink"/.test(tag)) continue;
    const href = /\bhref="\.\/([^"#?]+)/.exec(tag);
    if (!href) continue;
    let title;
    try { title = decodeURIComponent(unescapeHtml(href[1])).replace(/_/g, " "); } catch { continue; }
    if (NOT_ARTICLES.test(title) || title === self) continue;
    links.add(title);
  }
  return [...links];
}

const titles = readJson(join(here, "titles.json"), {});
const file = join(dataDir, "links.json");
const links = readJson(file, {});
const todo = [...new Set(Object.values(titles).map(t => t.title).filter(Boolean))].filter(t => !links[t]);
console.log(todo.length + " articles to fetch, " + Object.keys(links).length + " already saved");

let done = 0, failed = [];
await pool(todo, 2, async title => {
  try {
    const html = await rest("page/html/" + pagePath(title), { json: false });
    if (html == null) { failed.push(title + " (404)"); return; }
    links[title] = articleLinks(html, title);
  } catch (e) { failed.push(title + " (" + e.message + ")"); }
  if (++done % 100 === 0) { writeJson(file, links); console.log(done + "/" + todo.length); }
});
writeJson(file, links);
const sizes = Object.values(links).map(l => l.length).sort((a, b) => a - b);
console.log("\n" + Object.keys(links).length + " articles saved; median " + sizes[sizes.length >> 1] + " links, max " + sizes[sizes.length - 1] + (failed.length ? "; failed: " + failed.join(", ") : ""));
