// Step 4: write the link data the proxy serves itself as static files, worker/linkdata/
// (layout in worker/src/linkfilter.js). Not committed: about 6,000 small files, rebuilt from the
// downloads in wiki/data/. Easy-mode answers are everyday things whose big articles share many
// links by chance, so pairs of two easy-mode answers get their own, stricter threshold; every other
// pair gets the hard one. With a third threshold, it also writes each answer's embedding (6-embed.mjs)
// so the proxy can send pairs that are close in meaning to the judge even when their articles do not
// link (the threshold is on adjusted similarity, see meaning.mjs; pick it with 7-calibrate-meaning.mjs).
// Usage: node wiki/4-assets.mjs <easy threshold> <hard threshold> [meaning threshold]   (pick them with 3-calibrate.mjs)
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { root, loadTiles } from "./lib.mjs";
import { loadFeatures } from "./features.mjs";
import { loadEmbeddings, quantize, DIMS } from "./meaning.mjs";
import { encodeFingerprint, encodeShard, shardOfKey } from "../worker/src/linkfilter.js";

const easyThreshold = Number(process.argv[2]), hardThreshold = Number(process.argv[3]), meaningThreshold = Number(process.argv[4]) || 0;
if (!(easyThreshold > 0 && hardThreshold > 0)) { console.error("usage: node wiki/4-assets.mjs <easy threshold> <hard threshold>, e.g. 0.004 0.002"); process.exit(1); }

const PER_SHARD = 8, ANS_SHARDS = 1024, DICT_SIZE = 1000, VEC_PER_SHARD = 64;
const { tiles, game } = await loadTiles();
const F = loadFeatures();
const easyOnly = new Set(tiles.filter(t => t.questions.every(q => game.EASY_QUESTIONS.includes(q))).map(t => t.key));

const out = join(root, "worker/linkdata");
rmSync(out, { recursive: true, force: true });
for (const d of ["ans", "fp", "dict", "vec"]) mkdirSync(join(out, d), { recursive: true });

// Answers: key -> [article, easy-only] and, with meaning data, [..., embedding row, base × 10000]
const E = meaningThreshold ? loadEmbeddings() : null;
if (meaningThreshold && !E) { console.error("no embeddings: run node wiki/6-embed.mjs first"); process.exit(1); }
const ans = Array.from({ length: ANS_SHARDS }, () => ({}));
const rows = [];
let mapped = 0;
for (const t of tiles) {
  const i = F.articleOf(t.key);
  if (i === undefined) continue;
  const entry = [i, easyOnly.has(t.key) ? 1 : 0];
  const v = E && E.vec(t.key);
  if (v) { entry.push(rows.length, Math.round(E.base(t.key) * 10000)); rows.push(quantize(v)); }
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

const info = { easyThreshold, hardThreshold, ...(meaningThreshold ? { meaningThreshold, embedded: rows.length } : {}), answers: mapped, articles: F.articles.length, sharedLinks: F.vocab.length, built: new Date().toISOString().slice(0, 10) };
writeFileSync(join(out, "meta.json"), JSON.stringify({ perShard: PER_SHARD, ansShards: ANS_SHARDS, dictSize: DICT_SIZE, easyThreshold, hardThreshold, ...(meaningThreshold ? { meaningThreshold, dims: DIMS, vecPerShard: VEC_PER_SHARD } : {}), info }));
const files = ANS_SHARDS + Math.ceil(F.articles.length / PER_SHARD) + Math.ceil(F.vocab.length / DICT_SIZE) + Math.ceil(rows.length / VEC_PER_SHARD) + 1;
console.log(`wrote worker/linkdata: ${mapped} answers on ${F.articles.length} articles, ${F.vocab.length.toLocaleString()} shared links, ${files} files, fingerprints ${(bytes / 1048576).toFixed(1)} MB${rows.length ? `, ${rows.length} embeddings ${(rows.length * DIMS / 1048576).toFixed(1)} MB` : ""}`);
