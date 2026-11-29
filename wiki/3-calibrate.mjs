// Step 3: choose the sharing threshold. For a range of thresholds, shows how many pairs would
// still go to the LLM and which real connections the filter would wrongly score as unrelated.
// Uses the reference scores in calibration/ (one person's judgment, written before link data was
// looked at): 200 random + 60 player-style easy-mode pairs, plus hard-mode player-style pairs.
// Usage: node wiki/3-calibrate.mjs
import { join } from "node:path";
import { here, readJson, loadTiles } from "./lib.mjs";
import { loadFeatures, passes } from "./features.mjs";

const { tiles, game } = await loadTiles();
const F = loadFeatures();
const key = name => game.normTile(name);
const known = new Set(tiles.map(t => t.key));

const ref = readJson(join(here, "calibration/reference.json"));
const easy = readJson(join(here, "calibration/sample.json")).map(p => ({ ...p, ref: ref[p.id] }));
const hardAll = readJson(join(here, "calibration/hard-pairs.json")).pairs.map(([a, b, r]) => ({ a, b, ref: r, set: "hard" }));
const hard = hardAll.filter(p => known.has(key(p.a)) && known.has(key(p.b)));
console.log("hard-mode pairs: " + hard.length + " of " + hardAll.length + " have both answers in the bank (skipped: " + hardAll.filter(p => !hard.includes(p)).map(p => p.a + "/" + p.b).join(", ") + ")");

const rows = [...easy, ...hard].map(p => ({ ...p, f: F.features(key(p.a), key(p.b)) }));
const noData = rows.filter(r => !r.f);
if (noData.length) console.log("no link data (always judged): " + noData.map(r => r.a + "/" + r.b).join(", "));

// Pass rate over every cross-question pair a real game can produce, per mode.
const byQ = new Map();
for (const t of tiles) for (const q of t.questions) { if (!byQ.has(q)) byQ.set(q, []); byQ.get(q).push(t.key); }
const easyQs = game.EASY_QUESTIONS, hardQs = Object.keys(game.ANSWER_BANK).filter(q => !easyQs.includes(q));
function crossPairs(qs) {
  const out = [];
  for (let x = 0; x < qs.length; x++) for (let y = x + 1; y < qs.length; y++)
    for (const a of byQ.get(qs[x])) for (const b of byQ.get(qs[y])) if (a !== b) out.push(F.features(a, b));
  return out;
}
const easyPairs = crossPairs(easyQs), hardPairs = crossPairs(hardQs);
console.log("cross-question pairs: easy " + easyPairs.length.toLocaleString() + ", hard " + hardPairs.length.toLocaleString());

const pct = (n, d) => (d ? Math.round((100 * n) / d) : 0) + "%";
console.log("\nthreshold | LLM sees: easy table, hard table, random sample | misses (ref 40+): easy, hard | loose (15-39) missed");
for (const C of [0.002, 0.003, 0.004, 0.005, 0.006, 0.008, 0.01, 0.015, 0.02, Infinity]) {
  const p = f => passes(f, C);
  const real = rows.filter(r => r.ref >= 40), loose = rows.filter(r => r.ref >= 15 && r.ref < 40);
  const missE = real.filter(r => r.set !== "hard" && !p(r.f)), missH = real.filter(r => r.set === "hard" && !p(r.f));
  const random = rows.filter(r => r.set === "random");
  console.log(String(C).padEnd(9) + " | " + [pct(easyPairs.filter(p).length, easyPairs.length), pct(hardPairs.filter(p).length, hardPairs.length), pct(random.filter(r => p(r.f)).length, random.length)].join(", ").padEnd(16) +
    " | " + missE.length + "/" + real.filter(r => r.set !== "hard").length + ", " + missH.length + "/" + real.filter(r => r.set === "hard").length +
    " | " + loose.filter(r => !p(r.f)).length + "/" + loose.length + (missE.length + missH.length <= 8 ? "   [" + [...missE, ...missH].map(r => r.a + "/" + r.b).join(", ") + "]" : ""));
}
const cosOf = (lo, hi) => { const xs = rows.filter(r => r.f && !r.f.ab && !r.f.ba && r.ref >= lo && r.ref <= hi).map(r => r.f.cos); return xs.length ? (xs.reduce((a, b) => a + b) / xs.length).toFixed(4) + " (n=" + xs.length + ")" : "-"; };
console.log("\nmean sharing among pairs with no direct link: none " + cosOf(0, 14) + ", loose " + cosOf(15, 39) + ", 40+ " + cosOf(40, 100));
