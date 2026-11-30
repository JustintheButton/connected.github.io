// Step 8: sound-alikes. From the CMU Pronouncing Dictionary (data/cmudict/cmudict.dict, BSD
// licence, github.com/cmusphinx/cmudict), finds the words in answer names that sound like a
// differently spelled word in another answer (Seoul, Soul; Knight, Night) and the last words that
// rhyme (Boston, Austin; Rome, Home). Writes the SOUNDS block of src/game.html: the homophone groups
// and rhyme groups, each a space-separated list of words, so the page can give those pairs a loose
// score the way it does for names that share a word (soundAlike in src/game.html).
// Rhymes count from the last stressed vowel to the end of the word; the "cot" and "caught" vowels
// count as one (most American accents merge them).
// Usage: node wiki/8-sounds.mjs [--stats]
import { join } from "node:path";
import { readFileSync, writeFileSync } from "node:fs";
import { here, root, dataDir, loadTiles } from "./lib.mjs";

const { tiles, game } = await loadTiles();
const SKIP = new Set(["the", "and", "for", "with", "from", "into", "upon", "than", "this", "that", "who", "what", "how", "you", "your", "our", "his", "her", "its", "are", "was", "not", "but", "all",
  "von", "van", "der", "den", "das", "die", "des", "del", "della", "las", "los", "les", "une", "und"]);
const wordsOf = name => game.normTile(String(name).replace(/\s*\([^)]*\)/g, "")).split(" ").filter(w => w.length >= 3 && /^\p{L}+$/u.test(w) && !SKIP.has(w));

// Pronunciations: word -> list of phoneme arrays (stress digits kept for finding the rhyme).
const dict = new Map();
for (const line of readFileSync(join(dataDir, "cmudict/cmudict.dict"), "utf8").split("\n")) {
  const m = /^([a-z']+)(?:\(\d+\))? ([A-Z0-2 ]+?)(?: #.*)?$/.exec(line.trim());
  if (!m) continue;
  const phones = m[2].split(" ").map(p => p.replace(/^AO/, "AA"));
  if (!dict.has(m[1])) dict.set(m[1], []);
  dict.get(m[1]).push(phones);
}
const plain = phones => phones.map(p => p.replace(/\d/, "")).join(" ");
const rhymeOf = phones => {
  let at = -1;
  for (let i = phones.length - 1; i >= 0 && at < 0; i--) if (/1$/.test(phones[i])) at = i;
  for (let i = phones.length - 1; i >= 0 && at < 0; i--) if (/2$/.test(phones[i])) at = i;
  return at < 0 ? null : plain(phones.slice(at));
};

// Every word in an answer name, and every last word, with its sound keys.
const vocab = new Set(), lastWords = new Set();
for (const t of tiles) { const ws = wordsOf(t.name); ws.forEach(w => vocab.add(w)); if (ws.length) lastWords.add(ws[ws.length - 1]); }
const byHomophone = new Map(), byRhyme = new Map();
const add = (map, key, w) => { if (!map.has(key)) map.set(map, key, new Set()); };
for (const w of vocab) for (const p of dict.get(w) || []) { const k = plain(p); if (!byHomophone.has(k)) byHomophone.set(k, new Set()); byHomophone.get(k).add(w); }
for (const w of lastWords) for (const p of dict.get(w) || []) { const k = rhymeOf(p); if (!k) continue; if (!byRhyme.has(k)) byRhyme.set(k, new Set()); byRhyme.get(k).add(w); }

// Keep groups with two or more differently spelled words. A rhyme between a word and one that
// merely ends with it (ball, football) is wordplay already, so it does not need a rhyme group.
const groups = (map, minWords) => [...map.entries()].map(([k, ws]) => [k, [...ws]]).filter(([, ws]) => ws.length >= minWords);
const homophones = groups(byHomophone, 2);
const rhymes = groups(byRhyme, 2);
const sounds = {}; // word -> [homophone group or 0, rhyme group or 0]
homophones.forEach(([, ws], i) => ws.forEach(w => { sounds[w] = sounds[w] || [0, 0]; sounds[w][0] = i + 1; }));
rhymes.forEach(([, ws], i) => ws.forEach(w => { sounds[w] = sounds[w] || [0, 0]; sounds[w][1] = i + 1; }));

console.log(`${vocab.size} words in answer names (${[...vocab].filter(w => dict.has(w)).length} in the dictionary); ${homophones.length} homophone groups, ${rhymes.length} rhyme groups, ${Object.keys(sounds).length} words in either`);
console.log("homophones, e.g.: " + homophones.filter(([, ws]) => ws.length <= 3).slice(0, 40).map(([, ws]) => ws.join("/")).join(", "));
console.log("rhymes, e.g.: " + rhymes.sort((a, b) => a[1].length - b[1].length).filter(([, ws]) => ws.length <= 4).slice(0, 30).map(([k, ws]) => ws.join("/") + " [" + k + "]").join(", "));

// The groups are drawn from the dictionary, so its licence notice goes with them into the page.
const notice = readFileSync(join(dataDir, "cmudict/LICENSE"), "utf8").trim().replace(/\*\//g, "* /");
const block = "/* SOUNDS-START */\n// Words in answer names that sound alike, and last words that rhyme (wiki/8-sounds.mjs, from the CMU\n// Pronouncing Dictionary, github.com/cmusphinx/cmudict): groups of words, space-separated.\n/* The CMU Pronouncing Dictionary licence:\n\n" + notice + "\n*/\nconst SOUNDS = " + JSON.stringify({ homophones: homophones.map(([, ws]) => ws.join(" ")), rhymes: rhymes.map(([, ws]) => ws.join(" ")) }) + ";\n/* SOUNDS-END */\n";
if (!process.argv.includes("--stats")) {
  const gameFile = join(root, "src/game.html");
  let src = readFileSync(gameFile, "utf8");
  const START = "/* SOUNDS-START */", END = "/* SOUNDS-END */";
  if (src.includes(START)) src = src.slice(0, src.indexOf(START)) + src.slice(src.indexOf(END) + END.length + 1);
  const at = src.indexOf("/* BANK-END */");
  writeFileSync(gameFile, src.slice(0, at) + block + src.slice(at));
  console.log("wrote the SOUNDS block of src/game.html, " + (block.length / 1024).toFixed(0) + " KB");
}

// How often two random answers to different questions sound alike or rhyme (--stats).
export function soundMatch(table, wordsA, wordsB) {
  for (const x of wordsA) for (const y of wordsB) if (x !== y && table[x] && table[y] && table[x][0] && table[x][0] === table[y][0]) return ["sounds like", x, y];
  const la = wordsA[wordsA.length - 1], lb = wordsB[wordsB.length - 1];
  if (la && lb && la !== lb && !la.endsWith(lb) && !lb.endsWith(la) && table[la] && table[lb] && table[la][1] && table[la][1] === table[lb][1]) return ["rhymes with", la, lb];
  return null;
}
if (process.argv.includes("--stats")) {
  const byQ = Object.entries(game.ANSWER_BANK).map(([q, b]) => b.answers.slice(0, 150).map(l => l.split("|")[0]));
  let hits = { "sounds like": 0, "rhymes with": 0 }; const N = 200000, eg = [];
  const rand = n => Math.floor(Math.random() * n);
  for (let i = 0; i < N; i++) {
    const x = rand(byQ.length), y = rand(byQ.length); if (x === y) { i--; continue; }
    const a = byQ[x][rand(byQ[x].length)], b = byQ[y][rand(byQ[y].length)];
    const m = soundMatch(sounds, wordsOf(a), wordsOf(b));
    if (m) { hits[m[0]]++; if (eg.length < 40) eg.push(a + " / " + b + " (" + m[1] + " " + m[0] + " " + m[2] + ")"); }
  }
  console.log("\nrandom pairs: " + Object.entries(hits).map(([k, n]) => k + " " + (100 * n / N).toFixed(2) + "%").join(", ") + "\n" + eg.join("; "));
}
