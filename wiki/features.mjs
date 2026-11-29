// Link fingerprints for answer articles, shared by the calibration (3-calibrate.mjs) and the
// build of the proxy's link data (4-assets.mjs). For two answers A and B, using the articles they
// map to:
//   direct   A's article links to B's, or B's to A's
//   cosine   how much of their outgoing links they share, weighting each shared article by how
//            rare it is among all answer articles (log(N / how many link to it))^2 and dividing by
//            the size of both link lists, so big articles (countries, major cities) that share
//            many common links by chance do not look related.
// The comparison itself is worker/src/linkfilter.js's, so offline numbers match the proxy's.
import { join } from "node:path";
import { here, readJson, loadLinks } from "./lib.mjs";
import { compare } from "../worker/src/linkfilter.js";
import { isBoilerplate } from "./boilerplate.mjs";

export function loadFeatures() {
  const titles = readJson(join(here, "titles.json"), {});
  const links = loadLinks();
  const articles = [...new Set(Object.values(titles).map(t => t.title).filter(t => t && links.has(t)))].sort();
  const M = articles.length, index = new Map(articles.map((t, i) => [t, i]));

  // A page may link to an article through another name; count the answers' own spellings too.
  const nameTo = new Map(articles.map((t, i) => [t, i]));
  for (const t of Object.values(titles)) if (t.title && index.has(t.title) && !nameTo.has(t.name)) nameTo.set(t.name, index.get(t.title));

  // Intern every linked title, count how many answer articles link to each.
  const idOf = new Map(), df = [], linkIds = new Array(M);
  articles.forEach((t, i) => {
    const ids = new Set();
    for (const l of links.get(t)) {
      if (l === t || isBoilerplate(l)) continue; // citations and infobox fields (boilerplate.mjs)
      let id = idOf.get(l);
      if (id === undefined) { id = df.length; idOf.set(l, id); df.push(0); }
      if (!ids.has(id)) { ids.add(id); df[id]++; }
    }
    linkIds[i] = [...ids];
  });
  const weight = id => Math.log(M / df[id]) ** 2;

  // Only links that two or more answer articles share can ever overlap: they get compact ids,
  // in title order, and their titles name the overlap in the proxy's reasons.
  const linkTitles = [...idOf.keys()];
  const vocab = linkTitles.filter((_, id) => df[id] >= 2 && weight(id) > 0).sort();
  const vocabId = new Map(vocab.map((t, v) => [idOf.get(t), v]));

  const fingerprints = articles.map((t, i) => {
    let mass = 0;
    const shared = [];
    for (const id of linkIds[i]) {
      const w = weight(id);
      mass += w;
      const v = vocabId.get(id);
      if (v !== undefined) shared.push([v, Math.min(255, Math.round(w * 2))]);
    }
    shared.sort((a, b) => a[0] - b[0]);
    const direct = new Set();
    for (const l of links.get(t)) { const j = nameTo.get(l); if (j !== undefined && j !== i) direct.add(j); }
    return {
      mass: Math.sqrt(mass),
      direct: Uint32Array.from([...direct].sort((a, b) => a - b)),
      shared: Uint32Array.from(shared.map(s => s[0])),
      weights: Uint8Array.from(shared.map(s => s[1])),
    };
  });
  linkIds.length = 0;

  const articleOf = key => { const t = titles[key]; return t && t.title && index.has(t.title) ? index.get(t.title) : undefined; };
  const pair = (i, j) => (i === j ? { direct: true, cos: 1, top: [] } : compare(fingerprints[i], fingerprints[j], i, j));
  // Features for two answers by normalized key, or null when either has no article data.
  function features(keyA, keyB) {
    const i = articleOf(keyA), j = articleOf(keyB);
    return i === undefined || j === undefined ? null : pair(i, j);
  }
  return { titles, articles, articleOf, features, pair, fingerprints, vocab };
}

export const passes = (f, threshold) => !f || f.direct || f.cos >= threshold;
