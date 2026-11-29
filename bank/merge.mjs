// Puts the generated answer lists into the game: bank/hand/batch-*.json (written by hand) and
// bank/wikidata/answers.json (from Wikidata, clean.mjs). Rewrites the GENERATED block inside the
// bank in src/game.html, and records each new answer's Wikipedia article in wiki/titles.json.
// Questions already answered by hand in ANSWER_BANK keep their list.
//
// One name, two articles: "Mercury" may be the planet in one list and the element in another.
// Answers are scored by name across questions, so each name must mean one thing. The answer whose
// article is the name's main meaning keeps the name (a hand-kept list beats any generated one);
// the others are renamed to their article's title ("Mercury (element)"), and the plain name stays
// an accepted spelling in their own question.
//   node bank/merge.mjs
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { loadGame, readJson, writeJson, here as wikiDir } from "../wiki/lib.mjs";
import { checkTitles } from "./titles.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const gameFile = join(root, "src/game.html");
const START = "/* GENERATED-START */", END = "/* GENERATED-END */";

// The game as it is, without any earlier generated block.
let src = readFileSync(gameFile, "utf8");
if (src.includes(START)) src = src.slice(0, src.indexOf(START)) + src.slice(src.indexOf(END) + END.length + 1);
writeFileSync(gameFile, src);
const game = await loadGame();
const { normTile } = game;
const curated = game.ANSWER_BANK;

const lists = {}; // question -> {surnames, answers: [{name, aliases, wiki, n}], source}
for (const f of readdirSync(join(here, "hand")).filter(f => /^batch-\d+\.json$/.test(f)).sort((a, b) => parseInt(a.slice(6)) - parseInt(b.slice(6))))
  for (const [q, b] of Object.entries(JSON.parse(readFileSync(join(here, "hand", f), "utf8")))) lists[q] = { ...b, source: "hand" };
for (const [q, b] of Object.entries(JSON.parse(readFileSync(join(here, "wikidata/answers.json"), "utf8")))) lists[q] = { ...b, source: "wikidata" };
for (const q of Object.keys(lists)) if (curated[q]) delete lists[q];

// Answers added by hand to any generated list (bank/additions.json, found missing by
// bank/check-common.mjs): ["Name|other|spellings", "Wikipedia title if not the name"]. One already
// listed under any of those spellings gains the others; one listed under the same article takes
// this name (a cleaner one than Wikidata's) and keeps its old one as a spelling.
const additions = JSON.parse(readFileSync(join(here, "additions.json"), "utf8"));
for (const [q, adds] of Object.entries(additions)) {
  if (curated[q]) continue; // lists kept by hand in src/game.html are edited there
  if (!lists[q]) throw new Error("additions.json: no list for " + q);
  for (const [spelling, title] of adds) {
    const [name, ...aliases] = spelling.split("|");
    const wiki = title || name;
    const forms = [name, ...aliases].map(normTile);
    let have = lists[q].answers.find(a => [a.name, ...a.aliases].some(s => forms.includes(normTile(s))));
    if (!have) {
      have = lists[q].answers.find(a => a.wiki && normTile(a.wiki) === normTile(wiki));
      if (have) { have.aliases.unshift(have.name); have.name = name; }
    }
    if (have) have.aliases.push(...[name, ...aliases].filter(s => normTile(s) !== normTile(have.name)));
    else lists[q].answers.push({ name, aliases, wiki, n: 0 });
  }
}

const order = Object.values(game.QUESTION_BANK).flat();
const questions = Object.keys(lists).sort((a, b) => order.indexOf(a) - order.indexOf(b));
const missingQ = questions.filter(q => !order.includes(q));
if (missingQ.length) throw new Error("not in QUESTION_BANK: " + missingQ.join(", "));

// Articles, with redirects followed so two spellings of one article agree.
const titlesFile = join(wikiDir, "titles.json");
const titles = readJson(titlesFile, {});
const check = await checkTitles(questions.flatMap(q => lists[q].answers.map(a => a.wiki).filter(Boolean)));
for (const q of questions) for (const a of lists[q].answers) {
  const c = a.wiki && check[a.wiki];
  a.wiki = c && !c.missing && !c.disambig ? c.title : null;
  a.aliases = a.aliases.filter(s => !s.includes("|"));
  a.name = a.name.replace(/\|/g, "/");
}

// Everyone using each name: hand-kept answers first, then generated ones in question order.
const users = new Map(); // key -> [{q, title, curated, a}]
const use = (key, u) => { if (!users.has(key)) users.set(key, []); users.get(key).push(u); };
for (const [q, b] of Object.entries(curated)) for (const line of b.answers) {
  const key = normTile(line.split("|")[0]);
  use(key, { q, title: titles[key]?.title || null, curated: true });
}
for (const q of questions) for (const a of lists[q].answers) use(normTile(a.name), { q, title: a.wiki, curated: false, a, n: a.n || 0 });

const noun = q => q.replace(/^Name (a |an )?/, "").replace(/^famous /, "").split(/ (that|who|with|from|of|you|which|published|born|known) /)[0].split(/,| or /)[0].trim();
let renamed = 0;
const renames = [];
for (const [key, us] of users) {
  const titled = [...new Set(us.map(u => u.title).filter(Boolean))];
  const keeper =
    us.find(u => u.curated && u.title) || us.find(u => u.curated) ||
    us.filter(u => u.title && normTile(u.title) === key).sort((x, y) => y.n - x.n)[0] ||
    us.filter(u => u.title).sort((x, y) => y.n - x.n)[0] || us[0];
  for (const u of us) {
    if (u.curated || !u.a) continue;
    const clash = u.title ? u.title !== keeper.title && (titled.length > 1 || !keeper.title) : us.some(o => o.title);
    if (!clash || u === keeper) continue;
    // "Geography of Cyprus" under islands is still Cyprus: share the main article instead of renaming.
    if (u.title && keeper.title && /^(Geography of|.* \(island\)$)/.test(u.title) && u.title.includes(keeper.title.replace(/ \(.*\)$/, ""))) { u.a.wiki = keeper.title; continue; }
    const to = u.title && normTile(u.title) !== key ? u.title : u.a.name + " (" + noun(u.q) + ")";
    u.a.aliases = [u.a.name, ...u.a.aliases];
    renames.push(`${u.a.name} -> ${to}   [${u.q}; "${u.a.name}" stays ${keeper.title || keeper.q}]`);
    u.a.name = to;
    renamed++;
  }
}

// Within a list, a renamed answer may now repeat another's name or alias; keep the first.
let dupes = 0;
for (const q of questions) {
  const seen = new Set();
  lists[q].answers = lists[q].answers.filter(a => {
    const k = normTile(a.name);
    if (!k || seen.has(k)) { dupes++; return false; }
    seen.add(k);
    return true;
  });
  for (const a of lists[q].answers) a.aliases = [...new Set(a.aliases)].filter(s => { const k = normTile(s); return k && k !== normTile(a.name); });
}

// The generated block, one question a line.
const line = q => JSON.stringify(q) + ": " + JSON.stringify({ surnames: !!lists[q].surnames, answers: lists[q].answers.map(a => [a.name, ...a.aliases].join("|")) });
const block = START + "\n// Answer lists made by bank/merge.mjs from bank/hand/ (written by hand) and bank/wikidata/ (from\n// Wikidata, most famous first). Edit those files and rerun it, not this block.\nconst GENERATED_BANK = {\n" +
  questions.map(q => "  " + line(q) + ",").join("\n") + "\n};\nfor (const [q, b] of Object.entries(GENERATED_BANK)) if (!ANSWER_BANK[q]) ANSWER_BANK[q] = b;\n" + END + "\n";
src = readFileSync(gameFile, "utf8");
const at = src.indexOf("/* BANK-END */");
writeFileSync(gameFile, src.slice(0, at) + block + src.slice(at));

// Articles for the new answers (the first question to use a name sets its kind, as in loadTiles).
let added = 0;
for (const [key, t] of Object.entries(titles)) if (t.generated) delete titles[key]; // redone below
for (const q of questions) for (const a of lists[q].answers) {
  const key = normTile(a.name);
  if (titles[key]) continue; // a hand-kept answer's (1-resolve.mjs), or an earlier question's
  titles[key] = { name: a.name, kind: q.replace(/^Name\s+/i, ""), title: a.wiki, description: "", how: a.wiki ? lists[q].source : "no article", generated: true };
  added++;
}
writeJson(titlesFile, Object.fromEntries(Object.entries(titles).sort(([a], [b]) => (a < b ? -1 : 1))), true);
writeFileSync(join(wikiDir, "data", "renames.txt"), renames.join("\n") + "\n");
const total = questions.reduce((s, q) => s + lists[q].answers.length, 0);
console.log(`${questions.length} generated lists, ${total} answers; ${renamed} renamed for clashing names (wiki/data/renames.txt), ${dupes} dropped as repeats; ${added} article entries written`);
