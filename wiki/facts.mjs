// Wikidata facts about answers (downloaded by 9-facts.mjs), shared by 10-calibrate-facts.mjs and
// 4-assets.mjs. Two kinds of evidence that two answers are related:
//   direct  a fact of one is the other: Pizza's country of origin is Italy, the F40's
//           manufacturer is Ferrari
//   shared  both have the same value in the same group of properties: Ferrari (country Italy)
//           and Pizza (country of origin Italy) share the place Italy. A shared value counts for
//           more the fewer answers have it (ln of answers over answers with it), so "both from
//           the United States" counts for little and "both made in Maranello" for a lot.
// Years count as a shared value too: the decade from 1800 on, the century before.
import { join } from "node:path";
import { here, dataDir, readJson } from "./lib.mjs";

// Property -> [group, how to say it]. Values are only compared within a group.
export const PROPS = {
  P17: ["place", "country"], P495: ["place", "country of origin"], P27: ["place", "citizenship"], P131: ["place", "location"],
  P276: ["place", "location"], P19: ["place", "birthplace"], P20: ["place", "place of death"], P159: ["place", "headquarters"],
  P740: ["place", "founded in"], P840: ["place", "setting"],
  P170: ["maker", "creator"], P50: ["maker", "author"], P57: ["maker", "director"], P86: ["maker", "composer"], P175: ["maker", "performer"],
  P162: ["maker", "producer"], P176: ["maker", "manufacturer"], P112: ["maker", "founder"], P127: ["maker", "owner"], P749: ["maker", "parent company"],
  P178: ["maker", "developer"], P123: ["maker", "publisher"], P264: ["maker", "record label"], P272: ["maker", "production company"],
  P84: ["maker", "architect"], P58: ["maker", "screenwriter"], P161: ["maker", "cast member"],
  P136: ["topic", "genre"], P135: ["topic", "movement"], P101: ["topic", "field"], P641: ["topic", "sport"], P921: ["topic", "subject"],
  P462: ["color", "color"], P138: ["name", "named after"],
  P361: ["series", "part of"], P179: ["series", "series"], P8345: ["series", "franchise"], P1080: ["series", "fictional universe"],
  P1441: ["series", "appears in"], P1433: ["series", "published in"],
  P463: ["member", "member of"], P54: ["member", "team"], P102: ["member", "party"], P108: ["member", "employer"], P69: ["member", "educated at"], P118: ["member", "league"],
  P166: ["award", "award"], P800: ["work", "notable work"],
};

const eraOf = y => (y >= 1800 ? "D" + Math.floor(y / 10) * 10 : "C" + Math.floor((y - 1) / 100 + 1));
export const eraLabel = v => (v[0] === "D" ? "the " + v.slice(1) + "s" : (n => "the " + n + ([, "st", "nd", "rd"][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10] || "th") + " century")(Number(v.slice(1))));

export function loadFacts(tiles) {
  const titles = readJson(join(here, "titles.json"), {});
  const qids = readJson(join(dataDir, "qids.json"), {}), facts = readJson(join(dataDir, "facts.json"), {}), labels = readJson(join(dataDir, "fact-labels.json"), {});
  const qidOf = key => { const t = titles[key] && titles[key].title; return (t && qids[t]) || null; };
  // Each answer's facts as [group, value, property]; values are Q ids, or eras.
  const listOf = new Map();
  for (const t of tiles) {
    const q = qidOf(t.key), f = q && facts[q];
    if (!f) continue;
    const list = [], seen = new Set();
    for (const [p, v] of f.f) { const g = PROPS[p] && PROPS[p][0]; if (g && !seen.has(g + v)) { seen.add(g + v); list.push([g, v, p]); } }
    if (f.y) list.push(["era", eraOf(f.y), "year"]);
    listOf.set(t.key, list);
  }
  const count = new Map();
  for (const list of listOf.values()) for (const [g, v] of list) count.set(g + ":" + v, (count.get(g + ":" + v) || 0) + 1);
  const N = listOf.size;
  const weight = (g, v) => Math.log(N / (count.get(g + ":" + v) || 1));
  const label = v => (/^[DC]\d+$/.test(v) ? eraLabel(v) : labels[v] || v);
  return {
    N, qidOf, listOf, weight, label,
    // The facts two answers share, rarest first: [{ group, value, weight, label }].
    shared(a, b) {
      const la = listOf.get(a), lb = listOf.get(b);
      if (!la || !lb) return null;
      const inB = new Set(lb.map(([g, v]) => g + ":" + v)), out = [];
      for (const [g, v] of la) if (inB.has(g + ":" + v)) out.push({ group: g, value: v, weight: weight(g, v), label: label(v) });
      return out.sort((x, y) => y.weight - x.weight);
    },
    // A fact of one that is the other: { from, prop, to } (the answer keys and how to say it), or null.
    direct(a, b) {
      for (const [x, y] of [[a, b], [b, a]]) {
        const q = qidOf(y), list = listOf.get(x);
        const hit = q && list && list.find(([, v]) => v === q);
        if (hit) return { from: x, prop: PROPS[hit[2]] ? PROPS[hit[2]][1] : hit[2], to: y };
      }
      return null;
    },
  };
}
