// Link features for answer pairs, shared by the calibration (3-calibrate.mjs) and the table
// build (4-table.mjs). For two answers A and B, using the articles they map to:
//   direct   A's article links to B's, or B's to A's
//   cosine   how much of their outgoing links they share, weighting each shared article by how
//            rare it is among all answer articles (log(N / how many link to it))^2 and dividing by
//            the size of both link lists, so big articles (countries, major cities) that share
//            many common links by chance do not look related.
import { join } from "node:path";
import { here, dataDir, readJson } from "./lib.mjs";

export function loadFeatures() {
  const titles = readJson(join(here, "titles.json"), {});
  const links = readJson(join(dataDir, "links.json"), {});
  const articles = [...new Set(Object.values(titles).map(t => t.title).filter(t => t && links[t]))].sort();
  const M = articles.length, index = new Map(articles.map((t, i) => [t, i]));

  // A page may link to an article through another name; count the answers' own spellings too.
  const nameTo = new Map(articles.map((t, i) => [t, i]));
  for (const t of Object.values(titles)) if (t.title && index.has(t.title) && !nameTo.has(t.name)) nameTo.set(t.name, index.get(t.title));

  const linkedFrom = new Map(); // linked article title -> indices of answer articles linking to it
  const direct = Array.from({ length: M }, () => new Set());
  articles.forEach((t, i) => {
    for (const l of links[t]) {
      if (l === t) continue;
      let list = linkedFrom.get(l);
      if (!list) linkedFrom.set(l, (list = []));
      list.push(i);
      const j = nameTo.get(l);
      if (j !== undefined && j !== i) direct[i].add(j);
    }
  });

  const mass = new Float64Array(M);
  const dot = new Float32Array(M * M); // upper triangle: dot[i * M + j], i < j
  for (const list of linkedFrom.values()) {
    const w = Math.log(M / list.length) ** 2;
    for (const i of list) mass[i] += w;
    if (list.length < 2 || w === 0) continue;
    for (let x = 0; x < list.length; x++) {
      const row = list[x] * M;
      for (let y = x + 1; y < list.length; y++) dot[row + list[y]] += w;
    }
  }
  for (let i = 0; i < M; i++) mass[i] = Math.sqrt(mass[i]);

  const articleOf = key => { const t = titles[key]; return t && t.title && index.has(t.title) ? index.get(t.title) : undefined; };
  function pair(i, j) {
    if (i === j) return { same: true, ab: true, ba: true, cos: 1 };
    const [lo, hi] = i < j ? [i, j] : [j, i];
    return { ab: direct[i].has(j), ba: direct[j].has(i), cos: mass[lo] && mass[hi] ? dot[lo * M + hi] / (mass[lo] * mass[hi]) : 0 };
  }
  // Features for two answers by normalized key, or null when either has no article data.
  function features(keyA, keyB) {
    const i = articleOf(keyA), j = articleOf(keyB);
    return i === undefined || j === undefined ? null : pair(i, j);
  }
  return { titles, articles, articleOf, features, pair };
}

export const passes = (f, threshold) => !f || f.ab || f.ba || f.cos >= threshold;
