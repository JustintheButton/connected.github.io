// How well each pair of questions' answers connect, for dealing hard games that can be linked.
// For two questions, the share of pairs of their common answers (bank/common-answers.json) that the
// link filter would send to the judge: a direct link, enough shared links, answers close in meaning,
// or a Wikidata fact tying them (thresholds read from the built worker/linkdata/meta.json). Hard mode
// deals a few random six-category sets and keeps the one whose best loop connects most.
// Writes the QUESTION-LINKS block of src/game.html. Run after the link data is rebuilt:
//   node --max-old-space-size=8192 bank/question-links.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dataDir } from "../wiki/lib.mjs";
import { loadFeatures } from "../wiki/features.mjs";
import { loadEmbeddings } from "../wiki/meaning.mjs";
import { loadFacts } from "../wiki/facts.mjs";
import { loadTiles } from "../wiki/lib.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const gameFile = join(here, "..", "src/game.html");
const src = readFileSync(gameFile, "utf8");
const cut = n => src.slice(src.indexOf("/* " + n + "-START */"), src.indexOf("/* " + n + "-END */"));
const mod = join(dataDir, "game-links.mjs");
writeFileSync(mod, cut("SETTINGS") + "\n" + cut("BANK") + "\n" + cut("PURE") + "\nexport { ANSWER_BANK, QUESTION_BANK, buildIndex, matchAnswer, normTile };\n");
const g = await import(pathToFileURL(mod).href + "?t=" + Date.now());
const F = loadFeatures();
const common = JSON.parse(readFileSync(join(here, "common-answers.json"), "utf8"));

const meta = JSON.parse(readFileSync(join(here, "..", "worker/linkdata/meta.json"), "utf8"));
const LIMIT = meta.hardThreshold, MEANING = meta.meaningThreshold || Infinity;
const E = MEANING < Infinity ? loadEmbeddings() : null;
const FACT_W = meta.factWeight || Infinity;
const W = FACT_W < Infinity ? loadFacts((await loadTiles()).tiles) : null;
const factHit = (a, b) => { if (!W) return false; if (W.direct(a, b)) return true; const s = W.shared(a, b); return !!(s && s.length && s[0].weight >= FACT_W); };
const keyOf = new Map(); // article index -> an answer key on it, for the meaning check
const questions = Object.values(g.QUESTION_BANK).flat().filter(q => g.ANSWER_BANK[q]);
const articles = new Map(); // question -> article indexes of its common answers, when 3 or more have link data
for (const q of questions) {
  const index = g.buildIndex(g.ANSWER_BANK[q]), set = new Set();
  for (const a of common[q] || []) { const m = g.matchAnswer(index, a); const i = m && F.articleOf(g.normTile(m.name)); if (i !== undefined && i !== null && i !== false) { set.add(i); if (!keyOf.has(i)) keyOf.set(i, g.normTile(m.name)); } }
  if (set.size >= 3) articles.set(q, [...set].slice(0, 6));
}
const share = (qa, qb) => {
  let hit = 0, n = 0;
  for (const i of articles.get(qa)) for (const j of articles.get(qb)) { if (i === j) continue; const f = F.pair(i, j); n++; const m = E && f && !f.direct && f.cos < LIMIT ? E.similarity(keyOf.get(i), keyOf.get(j)) : null; if (f.direct || f.cos >= LIMIT || (m && m.adj >= MEANING) || factHit(keyOf.get(i), keyOf.get(j))) hit++; }
  return n ? hit / n : 0;
};

// One character a pair, upper triangle in question order: base 36 of round(share * 35); "-" when
// either question has too little link data (the deal then counts the average).
let pairs = "", sum = 0, count = 0;
for (let x = 0; x < questions.length; x++) for (let y = x + 1; y < questions.length; y++) {
  if (!articles.has(questions[x]) || !articles.has(questions[y])) { pairs += "-"; continue; }
  const v = share(questions[x], questions[y]);
  sum += v; count++;
  pairs += Math.round(Math.min(1, v) * 35).toString(36);
}
const START = "/* QUESTION-LINKS-START */", END = "/* QUESTION-LINKS-END */";
const block = START + "\n// How well each pair of questions' answers connect (bank/question-links.mjs); used to deal hard games.\nconst QUESTION_LINKS = " +
  JSON.stringify({ questions, average: Math.round(sum / count * 1000) / 1000, pairs }) + ";\n" + END + "\n";
let game = readFileSync(gameFile, "utf8");
if (game.includes(START)) game = game.slice(0, game.indexOf(START)) + game.slice(game.indexOf(END) + END.length + 1);
const at = game.indexOf("/* BANK-END */");
writeFileSync(gameFile, game.slice(0, at) + block + game.slice(at));
console.log(`question links: ${questions.length} questions, ${articles.size} with enough link data, average ${(sum / count).toFixed(3)}, ${(block.length / 1024).toFixed(0)} KB`);
