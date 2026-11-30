// Answer embeddings from 6-embed.mjs, shared by 7-calibrate-meaning.mjs and 4-assets.mjs.
// Meaning similarity is "adjusted": the cosine of two answers' embeddings minus the average of
// each one's usual cosine to random answers (its base), because some answers (short or generic
// ones) sit close to everything. The proxy computes the same from the files 4-assets.mjs writes.
import { join } from "node:path";
import { existsSync, readFileSync } from "node:fs";
import { dataDir, readJson } from "./lib.mjs";

export const DIMS = 1024;
const PROBES = 400;

export function loadEmbeddings() {
  const binFile = join(dataDir, "embeddings.bin");
  if (!existsSync(binFile)) return null;
  const keys = readJson(join(dataDir, "embeddings-keys.json"));
  const bin = new Float32Array(readFileSync(binFile).buffer.slice(0));
  const row = new Map(keys.map((k, i) => [k, i]));
  const vec = k => { const i = row.get(k); return i === undefined ? null : bin.subarray(i * DIMS, (i + 1) * DIMS); };
  const dot = (a, b) => { let s = 0; for (let i = 0; i < DIMS; i++) s += a[i] * b[i]; return s; };
  // Fixed random probes (same seed every run), so a base never changes between builds.
  let seed = 4242;
  const rand = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const probes = Array.from({ length: PROBES }, () => vec(keys[rand(keys.length)]));
  const baseCache = new Map();
  const base = k => {
    if (!baseCache.has(k)) { const v = vec(k); baseCache.set(k, v ? probes.reduce((s, p) => s + dot(v, p), 0) / PROBES : 0); }
    return baseCache.get(k);
  };
  const similarity = (a, b) => { const va = vec(a), vb = vec(b); if (!va || !vb) return null; const cos = dot(va, vb); return { cos, adj: cos - (base(a) + base(b)) / 2 }; };
  return { keys, vec, base, similarity };
}

// One embedding as signed bytes, scaled so its largest component is ±127. Cosines of these are
// within about 0.002 of the full-precision ones.
export function quantize(v) {
  let max = 0;
  for (const x of v) max = Math.max(max, Math.abs(x));
  const out = new Int8Array(v.length);
  for (let i = 0; i < v.length; i++) out[i] = Math.round((v[i] / (max || 1)) * 127);
  return out;
}
