// Step 3: choose the sharing threshold. For a range of thresholds, shows how many pairs would
// still go to the LLM and which real connections the filter would wrongly score as unrelated.
// Uses the reference scores in calibration/ (one person's judgment, written before link data was
// looked at): 200 random + 60 player-style easy-mode pairs, plus hard-mode player-style pairs.
// Usage: node wiki/3-calibrate.mjs
import { join } from "node:path";
import { here, readJson, loadTiles } from "./lib.mjs";
import { loadFeatures, passes } from "./features.mjs";
import { partialScore } from "../worker/src/linkfilter.js";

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

// Pass rate over pairs a real game can produce, per mode: answers to two different questions,
// drawn at random (all of them would be billions of pairs once the bank is large).
const byQ = new Map();
for (const t of tiles) if (F.articleOf(t.key) !== undefined) for (const q of t.questions) { if (!byQ.has(q)) byQ.set(q, []); byQ.get(q).push(t.key); }
const easyQs = game.EASY_QUESTIONS.filter(q => byQ.has(q)), hardQs = [...byQ.keys()].filter(q => !game.EASY_QUESTIONS.includes(q));
let seed = 12345;
const rand = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
function crossPairs(qs, n = 20000) {
  const out = [];
  while (out.length < n) {
    const x = rand(qs.length), y = rand(qs.length);
    if (x === y) continue;
    const A = byQ.get(qs[x]), B = byQ.get(qs[y]), a = A[rand(A.length)], b = B[rand(B.length)];
    if (a !== b) out.push(F.features(a, b));
  }
  return out;
}
const easyPairs = crossPairs(easyQs), hardPairs = crossPairs(hardQs);
console.log("random cross-question pairs: easy " + easyPairs.length.toLocaleString() + " from " + easyQs.length + " questions, hard " + hardPairs.length.toLocaleString() + " from " + hardQs.length + " questions");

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
const cosOf = (lo, hi) => { const xs = rows.filter(r => r.f && !r.f.direct && r.ref >= lo && r.ref <= hi).map(r => r.f.cos); return xs.length ? (xs.reduce((a, b) => a + b) / xs.length).toFixed(4) + " (n=" + xs.length + ")" : "-"; };
console.log("\nmean sharing among pairs with no direct link: none " + cosOf(0, 14) + ", loose " + cosOf(15, 39) + ", 40+ " + cosOf(40, 100));

// Partial credit for pairs the filter scores itself, at the thresholds given on the command line
// (default 0.004 easy, 0.002 hard): the score each reference band would get.
const [easyT, hardT] = [Number(process.argv[2]) || 0.004, Number(process.argv[3]) || 0.002];
const easyKeys = new Set(tiles.filter(t => t.questions.every(q => game.EASY_QUESTIONS.includes(q))).map(t => t.key));
const tOf = r => (easyKeys.has(key(r.a)) && easyKeys.has(key(r.b)) ? easyT : hardT);
const scored = rows.filter(r => r.f && !passes(r.f, tOf(r))).map(r => ({ ...r, s: partialScore(r.f.cos / tOf(r), r.f.top.length) }));
const dist = (lo, hi) => { const xs = scored.filter(r => r.ref >= lo && r.ref <= hi).map(r => r.s).sort((a, b) => a - b); return xs.length ? "n=" + xs.length + " median " + xs[xs.length >> 1] + ", mean " + (xs.reduce((a, b) => a + b) / xs.length).toFixed(1) + ", 10+ " + xs.filter(x => x >= 10).length : "-"; };
console.log("\npartial scores at " + easyT + " / " + hardT + " for pairs the filter scores: none (ref 0-14) " + dist(0, 14) + "; loose (15-39) " + dist(15, 39) + "; real (40+) " + dist(40, 100));
