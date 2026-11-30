// Step 7: choose the meaning-similarity threshold. A pair the Wikipedia link filter rules out is
// still sent to the judge when its two answers' embeddings (6-embed.mjs) are close enough. For a
// range of thresholds this shows how many random pairs would then reach the judge, and how many
// related pairs in the hand-scored sample (calibration/related-*.json, scored for relatedness
// before any similarity was computed) would still be ruled out.
//
// Similarity is "adjusted": the cosine minus the average of each answer's usual cosine to random
// answers, because some answers (short, generic ones) sit close to everything.
// Usage: node --max-old-space-size=8192 wiki/7-calibrate-meaning.mjs [easy link threshold] [hard link threshold]
import { join } from "node:path";
import { here, readJson, loadTiles } from "./lib.mjs";
import { loadFeatures, passes } from "./features.mjs";
import { loadEmbeddings } from "./meaning.mjs";

const [easyT, hardT] = [Number(process.argv[2]) || 0.003, Number(process.argv[3]) || 0.002];
const { tiles, game } = await loadTiles();
const F = loadFeatures();
const E = loadEmbeddings();
const row = new Set(E.keys);
const sim = E.similarity;
let seed = 4242;
const rand = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };

const easyOnly = new Set(tiles.filter(t => t.questions.every(q => game.EASY_QUESTIONS.includes(q))).map(t => t.key));
const linkPass = (a, b) => { const f = F.features(a, b); return f ? passes(f, easyOnly.has(a) && easyOnly.has(b) ? easyT : hardT) : null; };

// Hand-scored sample.
const sample = readJson(join(here, "calibration/related-sample.json"));
const ref = readJson(join(here, "calibration/related-reference.json"));
const rows = sample.map(p => { const a = game.normTile(p.a), b = game.normTile(p.b); return { ...p, r: ref[p.id], link: linkPass(a, b), s: sim(a, b) }; }).filter(r => r.s && r.link !== null);

// Random pairs of answers to two different questions, per mode.
const byQ = new Map();
for (const t of tiles) if (F.articleOf(t.key) !== undefined && row.has(t.key)) for (const q of t.questions) { if (!byQ.has(q)) byQ.set(q, []); byQ.get(q).push(t.key); }
const easyQs = game.EASY_QUESTIONS.filter(q => byQ.has(q)), hardQs = [...byQ.keys()].filter(q => !game.EASY_QUESTIONS.includes(q));
function randomPairs(qs, n = 10000) {
  const out = [];
  while (out.length < n) {
    const x = rand(qs.length), y = rand(qs.length);
    if (x === y) continue;
    const A = byQ.get(qs[x]), B = byQ.get(qs[y]), a = A[rand(Math.min(A.length, 150))], b = B[rand(Math.min(B.length, 150))];
    if (a !== b) out.push({ link: linkPass(a, b), s: sim(a, b) });
  }
  return out;
}
const easyRandom = randomPairs(easyQs), hardRandom = randomPairs(hardQs);
const pct = (n, d) => (d ? Math.round((100 * n) / d) : 0) + "%";

for (const measure of ["cos", "adj"]) {
  console.log("\n" + measure + ": threshold | judge sees (link or meaning): easy random, hard random | related (15+) ruled out | real (40+) ruled out | unrelated sample pairs let through");
  const values = rows.map(r => r.s[measure]).sort((a, b) => a - b);
  const qs = [0.5, 0.6, 0.7, 0.75, 0.8, 0.85, 0.9, 0.95].map(q => values[Math.floor(q * (values.length - 1))]);
  for (const T of [Infinity, ...qs.map(v => Math.round(v * 1000) / 1000)]) {
    const pass = r => r.link || r.s[measure] >= T;
    const rel = rows.filter(r => r.r >= 15), real = rows.filter(r => r.r >= 40), un = rows.filter(r => r.r < 15);
    const missReal = real.filter(r => !pass(r));
    console.log(String(T).padEnd(9) + " | " + pct(easyRandom.filter(pass).length, easyRandom.length).padEnd(5) + pct(hardRandom.filter(pass).length, hardRandom.length).padEnd(5) +
      " | " + (rel.filter(r => !pass(r)).length + "/" + rel.length).padEnd(7) + " | " + (missReal.length + "/" + real.length).padEnd(7) + " | " + un.filter(pass).length + "/" + un.length +
      (missReal.length && missReal.length <= 6 ? "   [" + missReal.map(r => r.a + "/" + r.b).join(", ") + "]" : ""));
  }
}
const showT = Number(process.env.SHOW) || 0;
if (showT) {
  const pass = r => r.link || r.s.adj >= showT;
  console.log("\nat adj " + showT + ": judge sees " + pct(easyRandom.filter(pass).length, easyRandom.length) + " of easy and " + pct(hardRandom.filter(pass).length, hardRandom.length) + " of hard random pairs; related (15+) ruled out " + rows.filter(r => r.r >= 15 && !pass(r)).length + "/" + rows.filter(r => r.r >= 15).length);
  console.log("\nat adj " + showT + ", related pairs still ruled out: " + rows.filter(r => r.r >= 15 && !pass(r)).map(r => r.a + "/" + r.b + " " + r.r + " (" + r.s.adj.toFixed(3) + ")").join("; "));
  console.log("\nunrelated pairs let through by meaning alone: " + rows.filter(r => r.r < 15 && !r.link && r.s.adj >= showT).map(r => r.a + "/" + r.b + " " + r.r + " (" + r.s.adj.toFixed(3) + ")").join("; "));
}
