// Step 10: choose how rare a shared Wikidata fact must be to send a pair to the judge. Starts from
// the link and meaning checks (thresholds as built into worker/linkdata/meta.json, or given), adds
// "one is a fact of the other, or they share a fact at least this rare" (facts.mjs), and shows how
// many random pairs would then reach the judge and how many hand-scored related pairs
// (calibration/related-*.json) would still be ruled out.
// Usage: node --max-old-space-size=8192 wiki/10-calibrate-facts.mjs [meaning threshold]
//        SHOW=<weight> ... lists what facts rescue and let through at that weight
import { join } from "node:path";
import { here, readJson, loadTiles } from "./lib.mjs";
import { loadFeatures, passes } from "./features.mjs";
import { loadEmbeddings } from "./meaning.mjs";
import { loadFacts } from "./facts.mjs";

const meta = readJson(join(here, "../worker/linkdata/meta.json"), {});
const easyT = meta.easyThreshold || 0.003, hardT = meta.hardThreshold || 0.002, meaningT = Number(process.argv[2]) || meta.meaningThreshold || 0.09;
const { tiles, game } = await loadTiles();
const F = loadFeatures(), E = loadEmbeddings(), W = loadFacts(tiles);
console.log(`facts for ${W.N} of ${tiles.length} answers; link thresholds ${easyT} / ${hardT}, meaning ${meaningT}`);
const easyOnly = new Set(tiles.filter(t => t.questions.every(q => game.EASY_QUESTIONS.includes(q))).map(t => t.key));
const base = (a, b) => {
  const f = F.features(a, b);
  if (!f) return null;
  if (passes(f, easyOnly.has(a) && easyOnly.has(b) ? easyT : hardT)) return true;
  const s = E.similarity(a, b);
  return !!(s && s.adj >= meaningT);
};
const factOf = (a, b) => { const d = W.direct(a, b), s = W.shared(a, b) || []; return { direct: d, best: s.length ? s[0].weight : 0, top: s[0] }; };

const sample = readJson(join(here, "calibration/related-sample.json")), ref = readJson(join(here, "calibration/related-reference.json"));
const rows = sample.map(p => { const a = game.normTile(p.a), b = game.normTile(p.b); return { ...p, r: ref[p.id], base: base(a, b), f: factOf(a, b) }; }).filter(r => r.base !== null);

const byQ = new Map();
for (const t of tiles) if (F.articleOf(t.key) !== undefined) for (const q of t.questions) { if (!byQ.has(q)) byQ.set(q, []); byQ.get(q).push(t.key); }
const easyQs = game.EASY_QUESTIONS.filter(q => byQ.has(q)), hardQs = [...byQ.keys()].filter(q => !game.EASY_QUESTIONS.includes(q));
let seed = 777;
const rand = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
const randomPairs = (qs, n = 10000) => {
  const out = [];
  while (out.length < n) {
    const x = rand(qs.length), y = rand(qs.length);
    if (x === y) continue;
    const A = byQ.get(qs[x]), B = byQ.get(qs[y]), a = A[rand(Math.min(A.length, 150))], b = B[rand(Math.min(B.length, 150))];
    if (a !== b) out.push({ base: base(a, b), f: factOf(a, b) });
  }
  return out;
};
const easyRandom = randomPairs(easyQs), hardRandom = randomPairs(hardQs);
const pct = (n, d) => (d ? Math.round((100 * n) / d) : 0) + "%";

console.log("\nshared-fact weight | judge sees: easy random, hard random | related (15+) ruled out | unrelated sample pairs let through");
for (const w of [Infinity, 9, 8, 7, 6, 5, 4]) {
  const pass = r => r.base || !!r.f.direct || r.f.best >= w;
  const label = w === Infinity ? "off" : String(w);
  console.log(label.padEnd(18) + " | " + pct(easyRandom.filter(pass).length, easyRandom.length).padEnd(5) + pct(hardRandom.filter(pass).length, hardRandom.length).padEnd(5) +
    " | " + (rows.filter(r => r.r >= 15 && !pass(r)).length + "/" + rows.filter(r => r.r >= 15).length).padEnd(7) + " | " + rows.filter(r => r.r < 15 && pass(r)).length + "/" + rows.filter(r => r.r < 15).length);
}
for (const [name, set] of [["easy", easyRandom], ["hard", hardRandom]]) {
  const extra = set.filter(r => !r.base);
  console.log(name + " random pairs the links and meaning rule out (" + extra.length + "): direct fact " + extra.filter(r => r.f.direct).length + "; shared fact weight 3+ " + extra.filter(r => r.f.best >= 3).length + ", 4+ " + extra.filter(r => r.f.best >= 4).length + ", 5+ " + extra.filter(r => r.f.best >= 5).length + ", 6+ " + extra.filter(r => r.f.best >= 6).length + "; examples: " + extra.filter(r => r.f.top && r.f.best >= 4).slice(0, 12).map(r => r.f.top.group + " " + r.f.top.label + " " + r.f.top.weight.toFixed(1)).join(", "));
}
console.log("(direct facts alone, any weight: easy " + pct(easyRandom.filter(r => !r.base && r.f.direct).length, easyRandom.length) + ", hard " + pct(hardRandom.filter(r => !r.base && r.f.direct).length, hardRandom.length) + " of random pairs newly sent)");

const show = Number(process.env.SHOW);
if (show) {
  const why = r => r.f.direct ? r.f.direct.from + ": " + r.f.direct.prop + " " + r.f.direct.to : r.f.top ? r.f.top.group + " " + r.f.top.label + " (" + r.f.top.weight.toFixed(1) + ")" : "";
  console.log("\nrescued by facts at " + show + ": " + rows.filter(r => !r.base && r.r >= 15 && (r.f.direct || r.f.best >= show)).map(r => r.a + "/" + r.b + " " + r.r + " [" + why(r) + "]").join("; "));
  console.log("\nlet through by facts, scored unrelated: " + rows.filter(r => !r.base && r.r < 15 && (r.f.direct || r.f.best >= show)).map(r => r.a + "/" + r.b + " " + r.r + " [" + why(r) + "]").join("; "));
  console.log("\nstill ruled out: " + rows.filter(r => !r.base && r.r >= 15 && !(r.f.direct || r.f.best >= show)).map(r => r.a + "/" + r.b + " " + r.r + (r.f.top ? " [" + why(r) + "]" : "")).join("; "));
}
