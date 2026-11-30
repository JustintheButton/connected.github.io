// The Wikipedia link filter. Before a pair of answers goes to the LLM judge, the proxy compares
// the Wikipedia articles the two answers map to:
//   related  one article links to the other, or they link to enough of the same less common
//            articles (a weighted, size-adjusted overlap at or above a threshold)
//   distant  anything less: scored at once, 0 to 14 by how much they share, with a reason naming
//            the rarest articles both link to. These pairs never reach the cache or the judge.
// The data is built offline by wiki/4-assets.mjs and served to the Worker as static files
// (worker/linkdata/, the ASSETS binding), so it can cover tens of thousands of answers without
// growing the Worker bundle:
//   meta.json          thresholds and layout
//   ans/<n>.json       answer key -> [article number, 1 if it only answers easy-mode questions]
//   fp/<n>.bin         link fingerprints of articles n*perShard .. n*perShard+perShard-1
//   dict/<n>.json      titles of shared-link ids n*dictSize .. n*dictSize+dictSize-1
//   vec/<n>.bin        answer embeddings n*vecPerShard .. (dims signed bytes each), when built
//                      with a meaning threshold
// A pair the links rule out still goes to the judge when the two answers are close in meaning:
// the cosine of their embeddings, minus the average of each one's usual cosine to random answers
// (its base, kept in ans/), at or above meta.meaningThreshold. That catches relations Wikipedia
// links miss: the same kind of thing (Lion, Poodle), shared themes, common associations.
// This file is also imported by the build script, so both sides share the encoding.

export const NO_LINK_REASON = "Not related: their Wikipedia articles don't link to each other or share any links.";

// Score for a pair below the threshold. `ratio` is overlap / threshold, from 0 up to (not
// including) 1. A pair sharing nothing scores 0; the closest misses score 14, just under the
// judge's "loose connection" band. Linear, because below the threshold overlap only weakly tells
// loose connections from none (calibration pairs: median ratio 0.27 against 0.17), so most
// unrelated pairs should stay near the 3 the judge gives them.
export function partialScore(ratio, shared) {
  if (!shared || !(ratio > 0)) return 0;
  return Math.max(1, Math.min(14, Math.round(14 * Math.min(ratio, 1))));
}
export function partialReason(score, titles) {
  if (!titles.length) return NO_LINK_REASON;
  const via = titles.length > 1 ? titles[0] + " and " + titles[1] : titles[0];
  return (score >= 8 ? "Only a distant link, through " : "Barely related: both Wikipedia articles mention ") + via + ".";
}

// Which ans/<n>.json holds a key (FNV-1a over UTF-16 code units).
export function shardOfKey(key, shards) {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) { h ^= key.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0) % shards;
}

// Fingerprint encoding. Varints (7 bits a byte) for counts and sorted id gaps.
// record: mass (float32, little-endian) | nDirect | nShared | direct ids as gaps | shared ids as gaps | nShared weight bytes
// A weight byte is round(weight * 2); weights are (ln(articles / how many articles link there))^2.
function putVarint(out, n) { while (n > 127) { out.push((n & 127) | 128); n >>>= 7; } out.push(n); }
export function encodeFingerprint({ mass, direct, shared, weights }) {
  const out = [];
  const f = new Uint8Array(new Float32Array([mass]).buffer);
  out.push(...f);
  putVarint(out, direct.length);
  putVarint(out, shared.length);
  let prev = 0;
  for (const d of direct) { putVarint(out, d - prev); prev = d; }
  prev = 0;
  for (const s of shared) { putVarint(out, s - prev); prev = s; }
  for (const w of weights) out.push(w);
  return out;
}
// A shard file is each article's record, prefixed by its length as a varint.
export function encodeShard(records) {
  const out = [];
  for (const r of records) { putVarint(out, r.length); out.push(...r); }
  return Uint8Array.from(out);
}
export function decodeFingerprint(bytes, slot) {
  let p = 0;
  const varint = () => { let n = 0, shift = 0, b; do { b = bytes[p++]; n += (b & 127) * 2 ** shift; shift += 7; } while (b & 128); return n; };
  for (let i = 0; i < slot; i++) { const len = varint(); p += len; }
  const len = varint();
  if (!len) return null;
  const mass = new DataView(bytes.buffer, bytes.byteOffset + p, 4).getFloat32(0, true);
  p += 4;
  const nDirect = varint(), nShared = varint();
  const direct = new Uint32Array(nDirect), shared = new Uint32Array(nShared);
  let v = 0;
  for (let i = 0; i < nDirect; i++) direct[i] = v += varint();
  v = 0;
  for (let i = 0; i < nShared; i++) shared[i] = v += varint();
  const weights = bytes.subarray(p, p + nShared);
  return { mass, direct, shared, weights };
}

function has(sorted, x) {
  let lo = 0, hi = sorted.length - 1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (sorted[mid] === x) return true; if (sorted[mid] < x) lo = mid + 1; else hi = mid - 1; }
  return false;
}

// Overlap of two fingerprints: the weighted cosine, and the shared ids by weight, largest first.
export function compare(fa, fb, ia, ib) {
  if (has(fa.direct, ib) || has(fb.direct, ia)) return { direct: true, cos: 1, top: [] };
  let i = 0, j = 0, dot = 0;
  const hits = [];
  while (i < fa.shared.length && j < fb.shared.length) {
    if (fa.shared[i] === fb.shared[j]) { const w = fa.weights[i] / 2; dot += w; hits.push([w, fa.shared[i]]); i++; j++; }
    else if (fa.shared[i] < fb.shared[j]) i++;
    else j++;
  }
  hits.sort((x, y) => y[0] - x[0]);
  return { direct: false, cos: fa.mass && fb.mass ? dot / (fa.mass * fb.mass) : 0, top: hits.slice(0, 2).map(h => h[1]) };
}

// How a shared Wikidata fact is put in a hint, by property group (wiki/facts.mjs).
const SHARED_SAY = { place: "tied to", maker: "by", topic: "in", color: "colored", name: "named after", series: "part of", member: "members of", award: "won", work: "known for", era: "from" };
// Eras are stored as negative numbers: 1960 for the 1960s, 15 for the 15th century.
export function eraLabel(n) {
  if (n >= 1000) return "the " + n + "s";
  const end = n % 100 > 10 && n % 100 < 14 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" })[n % 10] || "th";
  return "the " + n + end + " century";
}

// Cosine of two embeddings stored as signed bytes.
export function cosineBytes(a, b) {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

// `read(path)` returns a file from the link data as a Uint8Array, or null when it is missing.
// Returns null when there is no link data at all.
export async function makeLinkFilter(read, cacheSize = 400) {
  const metaBytes = await read("meta.json");
  if (!metaBytes) return null;
  const meta = JSON.parse(new TextDecoder().decode(metaBytes));
  const cache = new Map(); // path -> Promise of contents; files are small and rarely change
  const get = path => {
    let v = cache.get(path);
    if (!v) {
      v = read(path).catch(() => null);
      cache.set(path, v);
      if (cache.size > cacheSize) cache.delete(cache.keys().next().value);
    }
    return v;
  };
  const json = async path => { const b = await get(path); return b ? JSON.parse(new TextDecoder().decode(b)) : null; };
  const answer = async key => ((await json("ans/" + shardOfKey(key, meta.ansShards) + ".json")) || {})[key];
  const fingerprint = async i => {
    const b = await get("fp/" + Math.floor(i / meta.perShard) + ".bin");
    return b ? decodeFingerprint(b, i % meta.perShard) : null;
  };
  const title = async id => ((await json("dict/" + Math.floor(id / meta.dictSize) + ".json")) || [])[id % meta.dictSize];
  const vector = async row => {
    const b = await get("vec/" + Math.floor(row / meta.vecPerShard) + ".bin");
    const at = (row % meta.vecPerShard) * meta.dims;
    return b && b.length >= at + meta.dims ? new Int8Array(b.buffer, b.byteOffset + at, meta.dims) : null;
  };
  // Adjusted meaning similarity of two answer entries, or null without embeddings for both.
  const meaning = async (a, b) => {
    if (!meta.meaningThreshold || !(a[2] >= 0) || !(b[2] >= 0)) return null;
    const [va, vb] = await Promise.all([vector(a[2]), vector(b[2])]);
    return va && vb ? cosineBytes(va, vb) - (a[3] + b[3]) / 20000 : null;
  };
  // Wikidata facts that tie two answer entries together, as hints for the judge: one is a fact of
  // the other ("Pizza: country of origin Italy"), or they share a fact at least meta.factWeight
  // rare ("Both by Hayao Miyazaki"). null when there are none.
  const valueLabel = async v => (v < 0 ? eraLabel(-v) : ((await json("wd/" + (v % meta.wdShards) + ".json")) || {})[v]);
  const factHints = async (a, b, nameA, nameB) => {
    if (!meta.factWeight || !a[5] || !b[5]) return null;
    const hints = [];
    for (const [x, y, nx, ny] of [[a, b, nameA, nameB], [b, a, nameB, nameA]]) {
      const f = x[5];
      for (let i = 0; i < f.length; i += 3) if (y[4] && f[i + 1] === y[4]) { hints.push(nx + ": " + meta.props[f[i]][2] + " " + ny); break; }
    }
    const inB = new Set();
    for (let i = 0; i < b[5].length; i += 3) inB.add(meta.props[b[5][i]][1] + ":" + b[5][i + 1]);
    let best = null;
    for (let i = 0; i < a[5].length; i += 3) {
      const group = meta.props[a[5][i]][1], w = a[5][i + 2] / 10;
      if (w >= meta.factWeight && inB.has(group + ":" + a[5][i + 1]) && (!best || w > best.w)) best = { group, v: a[5][i + 1], w };
    }
    if (best) { const label = await valueLabel(best.v); if (label) hints.push("Both " + (SHARED_SAY[best.group] || "share") + " " + label); }
    return hints.length ? hints : null;
  };

  return {
    info: meta.info || {},
    // null: no link data for one of them, so the judge decides. Otherwise { related, cos, threshold },
    // with `meaning` when closeness in meaning let it through, `facts` (hints for the judge) when
    // Wikidata ties them, and, when not related, the score and reason to give the pair.
    async check(keyA, keyB, nameA = keyA, nameB = keyB) {
      const [a, b] = await Promise.all([answer(keyA), answer(keyB)]);
      if (!a || !b) return null;
      const facts = await factHints(a, b, nameA, nameB), hints = facts ? { facts } : {};
      if (a[0] === b[0]) return { related: true, cos: 1, threshold: 0, ...hints };
      const [fa, fb] = await Promise.all([fingerprint(a[0]), fingerprint(b[0])]);
      if (!fa || !fb) return null;
      const threshold = a[1] && b[1] ? meta.easyThreshold : meta.hardThreshold;
      const c = compare(fa, fb, a[0], b[0]);
      if (c.direct || c.cos >= threshold) return { related: true, cos: c.cos, threshold, ...hints };
      const m = await meaning(a, b);
      if (m !== null && m >= meta.meaningThreshold) return { related: true, cos: c.cos, threshold, meaning: m, ...hints };
      if (facts) return { related: true, cos: c.cos, threshold, byFacts: true, facts };
      const score = partialScore(c.cos / threshold, c.top.length);
      const titles = (await Promise.all(c.top.map(title))).filter(Boolean);
      return { related: false, cos: c.cos, threshold, score, reason: partialReason(score, titles) };
    },
  };
}
