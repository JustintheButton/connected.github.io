// Turns the raw Wikidata results (fetch.mjs) into answer lists: bank/wikidata/answers.json, in the
// same shape as the hand-written batches. Prints a short review of every list.
//   node bank/wikidata/clean.mjs
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { SPECS } from "./specs.mjs";
import { rawFile } from "./fetch.mjs";
import { loadGame } from "../../wiki/lib.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const { normTile } = await loadGame();
const EXTRA = JSON.parse(readFileSync(join(here, "extra.json"), "utf8")); // hand additions and removals per question

const LATIN = /^[\p{Script=Latin}\p{N}\s\-'’.&!:+#/]+$/u;
const NON_LATIN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Cyrillic}\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Devanagari}\p{Script=Thai}\p{Script=Greek}]/u;
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const CLUB = /\s+(F\.?\s?C\.?|A\.?F\.?C\.?|C\.?F\.?|S\.?C\.?|CF|FC)$/;

function aliasOk(a, spec) {
  if (a.length < 2 || a.length > 40 || /[()[\]{},;]/.test(a) || /^Q\d+$/.test(a) || !LATIN.test(a)) return false;
  const words = a.trim().split(/\s+/).length;
  return words <= (spec.surnames ? 4 : 6);
}

const out = {};
const review = [];
for (const [q, spec] of Object.entries(SPECS)) {
  const file = rawFile(q);
  if (!existsSync(file)) { review.push(`MISSING ${q}`); continue; }
  const { rows } = JSON.parse(readFileSync(file, "utf8"));
  const extra = EXTRA[q] || {};
  const drop = new Set((extra.drop || []).map(normTile));
  const answers = [];
  const byName = new Set();
  for (const r of rows) {
    if (!r.label) r.label = r.title.replace(/ \([^)]*\)$/, ""); // labels kept only in the "mul" language
    if (!r.label || /^Q\d+$/.test(r.label) || /^(List|Lists|Index|Outline) of /.test(r.title)) continue;
    // People pick up side occupations (a singer listed as a photographer): their description must name the field.
    if (spec.desc && !spec.desc.test(r.desc)) continue;
    if (spec.notDesc && spec.notDesc.test(r.desc)) continue;
    if (spec.notName && spec.notName.test(r.label)) continue;
    if (NON_LATIN.test(r.label)) continue;
    let name = cap(r.label.trim());
    let aliases = r.aliases.map(a => a.trim()).filter(a => aliasOk(a, spec));
    const plainTitle = r.title.replace(/ \([^)]*\)$/, "");
    if (plainTitle !== name && aliasOk(plainTitle, spec)) aliases.push(plainTitle);
    if (plainTitle.length < name.length && (name.startsWith(plainTitle) || spec.club) && aliasOk(plainTitle, spec)) { aliases.push(name); name = plainTitle; }
    if (spec.club && CLUB.test(name)) { aliases.push(name); name = name.replace(CLUB, ""); }
    if (spec.club && /^(FC|AFC|AC|AS|SS|SL|SC|RC|CA|CR|SE|SK|FK|NK|PSV|1\. FC)\s/.test(name)) aliases.push(name.replace(/^\S+\s+/, ""));
    if (spec.short && name.length > 12) {
      const abbr = aliases.find(a => /^[A-Z0-9]{2,6}$/.test(a));
      if (abbr) { aliases = [name, ...aliases.filter(a => a !== abbr)]; name = abbr; }
    }
    const key = normTile(name);
    if (!key || byName.has(key) || drop.has(key)) continue;
    byName.add(key);
    answers.push({ name, aliases, wiki: r.title, n: r.n, qid: r.qid, desc: r.desc });
    if (answers.length >= spec.limit) break;
  }
  // Hand additions (answers Wikidata misses or ranks too low), placed by the rank given.
  for (const a of extra.add || []) {
    if (byName.has(normTile(a.name))) { // already listed: only its extra spellings are added
      const have = answers.find(x => normTile(x.name) === normTile(a.name));
      if (have) have.aliases.push(...(a.aliases || []));
      continue;
    }
    byName.add(normTile(a.name));
    answers.splice(Math.min(a.at ?? answers.length, answers.length), 0, { name: a.name, aliases: a.aliases || [], wiki: a.wiki, n: 0, qid: "", desc: "added by hand" });
  }
  // Aliases: drop any that is another answer's name, or that two answers share, or repeats its own name.
  const names = new Map(answers.map((a, i) => [normTile(a.name), i]));
  const aliasOwners = new Map();
  answers.forEach((a, i) => { for (const al of new Set(a.aliases.map(normTile))) aliasOwners.set(al, aliasOwners.has(al) ? -1 : i); });
  for (const [i, a] of answers.entries()) {
    const seen = new Set([normTile(a.name)]);
    a.aliases = a.aliases.filter(al => {
      const k = normTile(al);
      if (!k || seen.has(k) || names.has(k) || aliasOwners.get(k) !== i) return false;
      seen.add(k);
      return true;
    }).sort((x, y) => x.length - y.length).slice(0, 8);
  }
  out[q] = { surnames: !!spec.surnames, answers };
  const show = answers.map(a => a.name);
  review.push(`${q} [${answers.length}${rows.length >= (spec.pool || Math.ceil(spec.limit * 1.4)) ? ", capped" : ""}]: ${show.slice(0, 14).join(", ")} … ${show.slice(-4).join(", ")}`);
}
writeFileSync(join(here, "answers.json"), JSON.stringify(out, null, 1) + "\n");
console.log(review.join("\n"));
console.log(`\n${Object.values(out).reduce((s, b) => s + b.answers.length, 0)} answers in ${Object.keys(out).length} lists`);
