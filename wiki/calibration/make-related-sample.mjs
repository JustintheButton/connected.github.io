// Builds related-sample.json: answer pairs to score by hand for relatedness (the rules in
// JUDGE_RULES), used by 7-calibrate-meaning.mjs to choose the meaning-similarity threshold.
// Random pairs of common answers to two different questions (easy and hard), plus the
// player-style pairs from the older calibration sets. Fixed seed, so reruns give the same sample.
import { join } from "node:path";
import { writeFileSync } from "node:fs";
import { here, readJson, loadTiles } from "../lib.mjs";

const { game } = await loadTiles();
let seed = 2026;
const rand = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
const top = (q, n) => game.ANSWER_BANK[q].answers.slice(0, n).map(l => l.split("|")[0]);
const kind = q => q.replace(/^Name\s+/i, "");
const easyQs = game.EASY_QUESTIONS, hardQs = Object.keys(game.ANSWER_BANK).filter(q => !easyQs.includes(q));
const out = [], seen = new Set();
const add = (set, a, qa, b, qb) => {
  const k = [a, b].sort().join("|");
  if (a === b || seen.has(k)) return false;
  seen.add(k); out.push({ id: set[0] + out.length, set, a, a_is: kind(qa), b, b_is: kind(qb) }); return true;
};
for (const [set, qs, n, count] of [["easy", easyQs, 60, 150], ["hard", hardQs, 120, 250]]) {
  let made = 0;
  while (made < count) {
    const x = rand(qs.length), y = rand(qs.length);
    if (x === y) continue;
    const A = top(qs[x], n), B = top(qs[y], n);
    if (add(set, A[rand(A.length)], qs[x], B[rand(B.length)], qs[y])) made++;
  }
}
// Player-style pairs from the older sets, with the question each answer belongs to.
const qOf = name => Object.keys(game.ANSWER_BANK).find(q => game.ANSWER_BANK[q].answers.some(l => l.split("|")[0] === name));
const older = [...readJson(join(here, "calibration/player-pairs.json")), ...readJson(join(here, "calibration/hard-pairs.json")).pairs.map(([a, b]) => [a, b])];
for (const [a, b] of older) { const qa = qOf(a), qb = qOf(b); if (qa && qb) add("player", a, qa, b, qb); }
writeFileSync(join(here, "calibration/related-sample.json"), JSON.stringify(out, null, 0).replace(/\},\{/g, "},\n{") + "\n");
console.log(out.length + " pairs: " + ["easy", "hard", "player"].map(s => s + " " + out.filter(p => p.set === s).length).join(", "));
