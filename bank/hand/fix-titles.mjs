// Proposes articles for hand-written answers whose title is missing or a disambiguation page,
// by searching Wikipedia for the answer plus a word from its question.
//   node bank/hand/fix-titles.mjs          writes wiki/data/hand-title-fixes.tsv to review
//   node bank/hand/fix-titles.mjs --apply  writes the reviewed fixes into batch-N.json
// In the .tsv, edit the "new" column (or put "-" to drop the answer) before applying.
import { join } from "node:path";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { action, dataDir } from "../../wiki/lib.mjs";
import { checkTitles } from "../titles.mjs";

const here = join(dataDir, "..", "..", "bank", "hand");
const tsv = join(dataDir, "hand-title-fixes.tsv");
const files = readdirSync(here).filter(f => /^batch-\d+\.json$/.test(f));
const load = f => JSON.parse(readFileSync(join(here, f), "utf8"));

if (process.argv.includes("--apply")) {
  const fixes = readFileSync(tsv, "utf8").trim().split("\n").slice(1).map(l => l.split("\t"));
  let changed = 0, dropped = 0;
  for (const f of files) {
    const data = load(f);
    for (const [q, b] of Object.entries(data)) {
      b.answers = b.answers.filter(a => {
        const fix = fixes.find(x => x[0] === f && x[1] === q && x[2] === a.name);
        if (!fix) return true;
        if (fix[4] === "-") { dropped++; return false; }
        // An empty "new" means no confident article: the answer keeps no title and gets no link data.
        const to = fix[4] || null;
        if (to !== a.wiki) { a.wiki = to; changed++; }
        return true;
      });
    }
    writeFileSync(join(here, f), JSON.stringify(data, null, 1) + "\n");
  }
  console.log(`changed ${changed} titles, dropped ${dropped} answers`);
  process.exit(0);
}

// A word that tells search what kind of thing the question wants.
const HINT = [
  [/olympic|city|town|capital/i, "city"], [/country|mediterranean/i, "country"], [/language/i, "language"],
  [/god|goddess|deity|pharaoh/i, "mythology"], [/monster|role-playing/i, "Dungeons & Dragons"], [/ship/i, "ship"],
  [/novel|book|author|detective|villain/i, "novel"], [/song/i, "song"], [/genre/i, "music genre"], [/actor|star|presenter/i, ""],
  [/drama|sitcom|documentary/i, "TV series"], [/spaceship/i, "starship"], [/aircraft/i, "aircraft"], [/computer|gadget|invention/i, "device"],
  [/website|social/i, "website"], [/company|brand|chain|maker|watchmaker/i, "company"], [/dish|food|fruit|bread|cheese/i, "food"],
  [/tree|flower/i, "plant"], [/cat|bird|animal|creature|species|venomous/i, "animal"], [/storm/i, "weather"], [/sport|race|rivalry/i, "sport"],
  [/esport|video game/i, "video game"], [/speech/i, "speech"], [/experiment|theory|law|equation/i, "physics"], [/disease|medical|body/i, "medicine"],
  [/puzzle|tradition|hobby|fabric|color|toolbox|furniture|appliance|transport|uniform|beach/i, ""],
];
const hintFor = q => (HINT.find(([re]) => re.test(q)) || [null, ""])[1];

async function search(text) {
  const r = await action({ action: "query", generator: "search", gsrsearch: text, gsrlimit: "6", prop: "pageprops|description", ppprop: "disambiguation" });
  return (r.query?.pages || []).sort((a, b) => a.index - b.index).filter(p => !(p.pageprops && "disambiguation" in p.pageprops) && !/^(List|Lists|Index) of /.test(p.title));
}

const items = [];
for (const f of files) for (const [q, b] of Object.entries(load(f))) for (const a of b.answers) items.push({ f, q, a });
const res = await checkTitles(items.map(x => x.a.wiki));
const bad = items.filter(x => res[x.a.wiki].missing || res[x.a.wiki].disambig);
console.log(bad.length + " answers to look up");
const lines = ["file\tquestion\tname\told\tnew\tdescription\tproblem"];
for (const x of bad) {
  const base = x.a.wiki.replace(/ \(.*\)$/, "");
  const hint = hintFor(x.q);
  let hits = await search((hint ? base + " " + hint : base));
  if (!hits.length && hint) hits = await search(base);
  // Prefer an article whose title starts with the answer ("Nagano (city)", "Lake Placid, New York").
  const pick = hits.find(p => p.title.toLowerCase().startsWith(base.toLowerCase())) || hits[0];
  lines.push([x.f, x.q, x.a.name, x.a.wiki, pick ? pick.title : "", pick ? (pick.description || "") : "", res[x.a.wiki].missing ? "missing" : "disambig"].join("\t"));
}
writeFileSync(tsv, lines.join("\n") + "\n");
console.log("wrote " + tsv);
