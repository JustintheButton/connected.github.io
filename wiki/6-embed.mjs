// Step 6: embed every answer with a text-embedding model (Cloudflare Workers AI, free daily
// allowance, through Wrangler's login: no API key), so the proxy can tell how close two answers
// are in meaning even when their Wikipedia articles do not link (Lion and Poodle, Moon and
// Cheese). Each answer is embedded as its name, what kind of answer it is, and its Wikipedia
// short description ("Lion, a big cat: Large cat native to Africa and India"), which also picks
// the right meaning of names like Jaguar.
//
//   node wiki/6-embed.mjs --compare   embed only the calibration answers, several ways, and show
//                                     which text best predicts the hand scores (a few dozen neurons)
//   node wiki/6-embed.mjs             embed every answer (about 700 neurons), saved to
//                                     data/embeddings.bin (float32, one row per key) and
//                                     data/embeddings-keys.json; rerun to embed only new answers
import { join } from "node:path";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { here, root, dataDir, readJson, loadTiles, pool } from "./lib.mjs";

export const MODEL = "@cf/qwen/qwen3-embedding-0.6b";
import { DIMS } from "./meaning.mjs";
const PER_CALL = 100;

const titles = readJson(join(here, "titles.json"), {});
const descriptions = readJson(join(dataDir, "descriptions.json"), {});
const article = key => (titles[key] && titles[key].title) || null;
const describe = key => { const t = article(key); return (t && descriptions[t]) || (titles[key] && /^[A-Z0-9]/.test(titles[key].description || "") ? titles[key].description : "") || ""; };

// Ways of writing an answer as text; "full" is the one used.
export const VARIANTS = {
  name: t => t.name,
  kind: t => t.name + ", " + t.kind,
  description: t => { const d = describe(t.key); return d ? t.name + ": " + d : t.name; },
  full: t => { const d = describe(t.key); return t.name + ", " + t.kind + (d ? ": " + d : ""); },
};

async function withAI(fn) {
  const { getPlatformProxy } = await import(pathToFileURL(join(root, "worker/node_modules/wrangler/wrangler-dist/cli.js")).href);
  const proxy = await getPlatformProxy({ configPath: join(here, "embed/wrangler.toml") });
  try { return await fn(proxy.env.AI); } finally { await proxy.dispose(); }
}
async function embedAll(AI, texts, onBatch) {
  const out = new Array(texts.length);
  const batches = [];
  for (let i = 0; i < texts.length; i += PER_CALL) batches.push(i);
  let done = 0;
  await pool(batches, 4, async start => {
    for (let attempt = 0; ; attempt++) {
      try {
        const res = await AI.run(MODEL, { text: texts.slice(start, start + PER_CALL) });
        res.data.forEach((v, j) => { out[start + j] = v; });
        break;
      } catch (e) {
        if (attempt >= 4) throw e;
        await new Promise(r => setTimeout(r, 3000 * (attempt + 1)));
      }
    }
    if (onBatch) onBatch(++done, batches.length);
  });
  return out;
}
const cosine = (a, b, dims = a.length) => { let s = 0, na = 0, nb = 0; for (let i = 0; i < dims; i++) { s += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; } return s / Math.sqrt(na * nb); };
// Area under the ROC curve: the chance a random related pair scores above a random unrelated one.
const auc = (xs, ys) => { let win = 0; for (const x of xs) for (const y of ys) win += x > y ? 1 : x === y ? 0.5 : 0; return win / (xs.length * ys.length); };

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop());
if (isMain) {
  const { tiles, game } = await loadTiles();
  const byKey = new Map(tiles.map(t => [t.key, t]));
  if (process.argv.includes("--compare")) {
    const sample = readJson(join(here, "calibration/related-sample.json"));
    const ref = readJson(join(here, "calibration/related-reference.json"));
    const keys = [...new Set(sample.flatMap(p => [game.normTile(p.a), game.normTile(p.b)]))].filter(k => byKey.has(k));
    await withAI(async AI => {
      for (const [name, text] of Object.entries(VARIANTS)) {
        const vecs = await embedAll(AI, keys.map(k => text(byKey.get(k))));
        const at = new Map(keys.map((k, i) => [k, vecs[i]]));
        for (const dims of [1024, 256]) {
          const scored = sample.map(p => ({ r: ref[p.id], a: at.get(game.normTile(p.a)), b: at.get(game.normTile(p.b)) })).filter(p => p.a && p.b).map(p => ({ r: p.r, c: cosine(p.a, p.b, dims) }));
          const rel = scored.filter(p => p.r >= 15).map(p => p.c), un = scored.filter(p => p.r < 15).map(p => p.c), real = scored.filter(p => p.r >= 40).map(p => p.c);
          console.log(name.padEnd(12) + String(dims).padStart(5) + " dims  related (15+) vs not: AUC " + auc(rel, un).toFixed(3) + "   real (40+) vs not: AUC " + auc(real, un).toFixed(3) + "   n=" + scored.length);
        }
      }
    });
  } else {
    const keysFile = join(dataDir, "embeddings-keys.json"), binFile = join(dataDir, "embeddings.bin");
    const oldKeys = readJson(keysFile, []), old = existsSync(binFile) ? new Float32Array(readFileSync(binFile).buffer.slice(0)) : new Float32Array(0);
    const have = new Map(oldKeys.map((k, i) => [k, old.subarray(i * DIMS, (i + 1) * DIMS)]));
    const todo = tiles.filter(t => !have.has(t.key));
    console.log(todo.length + " answers to embed, " + have.size + " already saved");
    const started = Date.now();
    const vecs = todo.length ? await withAI(AI => embedAll(AI, todo.map(VARIANTS.full), (d, n) => { if (d % 25 === 0 || d === n) console.log(d + "/" + n + " calls after " + Math.round((Date.now() - started) / 1000) + "s"); })) : [];
    todo.forEach((t, i) => have.set(t.key, Float32Array.from(vecs[i])));
    const keys = tiles.map(t => t.key).filter(k => have.has(k));
    const bin = new Float32Array(keys.length * DIMS);
    keys.forEach((k, i) => bin.set(have.get(k), i * DIMS));
    writeFileSync(binFile, Buffer.from(bin.buffer));
    writeFileSync(keysFile, JSON.stringify(keys));
    console.log("saved " + keys.length + " embeddings, " + (bin.byteLength / 1048576).toFixed(0) + " MB");
  }
}
