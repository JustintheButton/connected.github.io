// Step 2: download each mapped article's outgoing links to other articles.
// Uses the article's HTML from Wikipedia's REST API (cached, so it is fast and not throttled the
// way the query API is) and keeps the links Wikipedia marks as article links. Each article is
// appended to data/links.ndjson as soon as it arrives, so the run can be stopped and resumed:
// rerun to fetch only articles not yet saved.
// Usage: node wiki/2-links.mjs [titles.txt ...]   (extra files: one article title per line)
import { join } from "node:path";
import { appendFileSync, readFileSync } from "node:fs";
import { here, readJson, rest, pagePath, pool, loadLinks, linksFile } from "./lib.mjs";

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

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop());
if (isMain) {
  const titles = readJson(join(here, "titles.json"), {});
  const wanted = new Set(Object.values(titles).map(t => t.title).filter(Boolean));
  for (const f of process.argv.slice(2)) for (const t of readFileSync(f, "utf8").split("\n")) if (t.trim()) wanted.add(t.trim());
  const links = loadLinks();
  const todo = [...wanted].filter(t => !links.has(t));
  console.log(todo.length + " articles to fetch, " + links.size + " already saved");

  let done = 0, saved = 0;
  const failed = [], started = Date.now();
  await pool(todo, 2, async title => {
    try {
      const html = await rest("page/html/" + pagePath(title), { json: false });
      if (html == null) failed.push(title + " (404)");
      else { appendFileSync(linksFile, JSON.stringify({ t: title, l: articleLinks(html, title) }) + "\n"); saved++; }
    } catch (e) { failed.push(title + " (" + e.message + ")"); }
    if (++done % 250 === 0) {
      const rate = done / ((Date.now() - started) / 60000);
      console.log(`${done}/${todo.length}, ${Math.round(rate)} a minute, about ${Math.round((todo.length - done) / rate)} minutes left`);
    }
  });
  console.log(`\nsaved ${saved}; ${failed.length} failed` + (failed.length ? ":\n" + failed.join("\n") : ""));
}
