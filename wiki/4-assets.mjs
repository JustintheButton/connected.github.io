// Step 4: write the link data the proxy serves itself as static files, worker/linkdata/
// (layout in worker/src/linkfilter.js). Not committed: about 6,000 small files, rebuilt from the
// downloads in wiki/data/. Easy-mode answers are everyday things whose big articles share many
// links by chance, so pairs of two easy-mode answers get their own, stricter threshold; every other
// pair gets the hard one. With a third threshold, it also writes each answer's embedding (6-embed.mjs)
// so the proxy can send pairs that are close in meaning to the judge even when their articles do not
// link (the threshold is on adjusted similarity, see meaning.mjs; pick it with 7-calibrate-meaning.mjs).
// With a fourth number, it also writes each answer's Wikidata facts (9-facts.mjs, facts.mjs): a pair
// where one is a fact of the other, or that shares a fact at least that rare, goes to the judge,
// with the facts as hints (pick the weight with 10-calibrate-facts.mjs).
// Usage: node wiki/4-assets.mjs <easy threshold> <hard threshold> [meaning threshold] [fact weight]   (pick them with 3-calibrate.mjs)
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { root, loadTiles } from "./lib.mjs";
import { loadFeatures } from "./features.mjs";
import { loadEmbeddings, quantize, DIMS } from "./meaning.mjs";
import { loadFacts, PROPS } from "./facts.mjs";
import { encodeFingerprint, encodeShard, shardOfKey } from "../worker/src/linkfilter.js";

const easyThreshold = Number(process.argv[2]), hardThreshold = Number(process.argv[3]), meaningThreshold = Number(process.argv[4]) || 0, factWeight = Number(process.argv[5]) || 0;
if (!(easyThreshold > 0 && hardThreshold > 0)) { console.error("usage: node wiki/4-assets.mjs <easy threshold> <hard threshold>, e.g. 0.004 0.002"); process.exit(1); }

const PER_SHARD = 8, ANS_SHARDS = 1024, DICT_SIZE = 1000, VEC_PER_SHARD = 64, WD_SHARDS = 256;
const { tiles, game } = await loadTiles();
const F = loadFeatures();
const easyOnly = new Set(tiles.filter(t => t.questions.every(q => game.EASY_QUESTIONS.includes(q))).map(t => t.key));

const out = join(root, "worker/linkdata");
rmSync(out, { recursive: true, force: true });
for (const d of ["ans", "fp", "dict", "vec", "wd"]) mkdirSync(join(out, d), { recursive: true });

// Answers: key -> [article, easy-only] and, with meaning data, [..., embedding row, base × 10000]
const E = meaningThreshold ? loadEmbeddings() : null;
if (meaningThreshold && !E) { console.error("no embeddings: run node wiki/6-embed.mjs first"); process.exit(1); }
// Facts: properties by number (the last one stands for the year), values as Q numbers, eras as
// negative numbers (-1960 for the 1960s, -15 for the 15th century).
const W = factWeight ? loadFacts(tiles) : null;
const PROP_LIST = [...Object.entries(PROPS).map(([p, [g, say]]) => [p, g, say]), ["year", "era", "from"]];
const propIndex = new Map(PROP_LIST.map(([p], i) => [p, i]));
const valueNum = v => (v[0] === "Q" ? Number(v.slice(1)) : v[0] === "D" ? -Number(v.slice(1)) : -Number(v.slice(1)));
const bankQids = W ? new Set(tiles.map(t => W.qidOf(t.key)).filter(Boolean)) : null;
const wdLabels = Array.from({ length: WD_SHARDS }, () => ({}));
let factCount = 0;
const encodeFacts = key => {
  const out = [];
  for (const [g, v, p] of W.listOf.get(key) || []) {
    const w = W.weight(g, v);
    // Shared facts below the weight never matter; any fact whose value is another answer can be direct.
    if (w < factWeight && !bankQids.has(v)) continue;
    out.push(propIndex.get(p), valueNum(v), Math.round(w * 10));
    if (w >= factWeight && v[0] === "Q") wdLabels[Math.abs(valueNum(v)) % WD_SHARDS][valueNum(v)] = W.label(v);
    factCount++;
  }
  return out;
};
const ans = Array.from({ length: ANS_SHARDS }, () => ({}));
const rows = [];
let mapped = 0;
for (const t of tiles) {
  const i = F.articleOf(t.key);
  if (i === undefined) continue;
  // [article, easy-only, embedding row or -1, base × 10000, Wikidata Q number or 0, facts as (property, value, weight × 10) triples]
  const entry = [i, easyOnly.has(t.key) ? 1 : 0, -1, 0];
  const v = E && E.vec(t.key);
  if (v) { entry[2] = rows.length; entry[3] = Math.round(E.base(t.key) * 10000); rows.push(quantize(v)); }
  if (W) { const q = W.qidOf(t.key); entry.push(q ? Number(q.slice(1)) : 0, encodeFacts(t.key)); }
  ans[shardOfKey(t.key, ANS_SHARDS)][t.key] = entry;
  mapped++;
}
// Embeddings, VEC_PER_SHARD rows of DIMS signed bytes a file.
for (let s = 0; s * VEC_PER_SHARD < rows.length; s++) {
  const part = rows.slice(s * VEC_PER_SHARD, (s + 1) * VEC_PER_SHARD), file = new Int8Array(part.length * DIMS);
  part.forEach((r, j) => file.set(r, j * DIMS));
  writeFileSync(join(out, "vec", s + ".bin"), new Uint8Array(file.buffer));
}
ans.forEach((m, n) => writeFileSync(join(out, "ans", n + ".json"), JSON.stringify(m)));
if (W) wdLabels.forEach((m, n) => writeFileSync(join(out, "wd", n + ".json"), JSON.stringify(m)));

// Fingerprints, PER_SHARD articles a file.
let bytes = 0;
for (let s = 0; s * PER_SHARD < F.articles.length; s++) {
  const recs = F.fingerprints.slice(s * PER_SHARD, (s + 1) * PER_SHARD).map(encodeFingerprint);
  const file = encodeShard(recs);
  bytes += file.length;
  writeFileSync(join(out, "fp", s + ".bin"), file);
}

// Titles of shared links, for the reasons.
for (let d = 0; d * DICT_SIZE < F.vocab.length; d++) writeFileSync(join(out, "dict", d + ".json"), JSON.stringify(F.vocab.slice(d * DICT_SIZE, (d + 1) * DICT_SIZE)));

const info = { easyThreshold, hardThreshold, ...(meaningThreshold ? { meaningThreshold, embedded: rows.length } : {}), ...(W ? { factWeight, facts: factCount } : {}), answers: mapped, articles: F.articles.length, sharedLinks: F.vocab.length, built: new Date().toISOString().slice(0, 10) };
writeFileSync(join(out, "meta.json"), JSON.stringify({ perShard: PER_SHARD, ansShards: ANS_SHARDS, dictSize: DICT_SIZE, easyThreshold, hardThreshold, ...(meaningThreshold ? { meaningThreshold, dims: DIMS, vecPerShard: VEC_PER_SHARD } : {}), ...(W ? { factWeight, props: PROP_LIST, wdShards: WD_SHARDS } : {}), info }));
const files = ANS_SHARDS + Math.ceil(F.articles.length / PER_SHARD) + Math.ceil(F.vocab.length / DICT_SIZE) + Math.ceil(rows.length / VEC_PER_SHARD) + (W ? WD_SHARDS : 0) + 1;
console.log(`wrote worker/linkdata: ${mapped} answers on ${F.articles.length} articles, ${F.vocab.length.toLocaleString()} shared links, ${files} files, fingerprints ${(bytes / 1048576).toFixed(1)} MB${rows.length ? `, ${rows.length} embeddings ${(rows.length * DIMS / 1048576).toFixed(1)} MB` : ""}${W ? `, ${factCount} facts` : ""}`);
