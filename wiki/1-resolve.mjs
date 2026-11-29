// Step 1: map every bank answer to its English Wikipedia article.
// Tries, in order: a hand-written override (overrides.json), the answer itself, then the
// answer with a Wikipedia-style qualifier for its question ("Titan (mythology)"). An article
// counts when its short description fits the question. Writes titles.json (committed) and lists
// the answers that still need a look in data/resolve-review.txt.
// Resumable: answers already in titles.json are kept. Usage: node wiki/1-resolve.mjs [--redo]
import { join } from "node:path";
import { writeFileSync } from "node:fs";
import { here, dataDir, loadTiles, readJson, writeJson, rest, pagePath, pool } from "./lib.mjs";

const FITS = {
  "a country": /country|state|kingdom|republic|nation|island|territory|principality|federation|emirate|sultanate|archipelago/i,
  "a famous city": /city|capital|town|municipality|commune|metropol|borough|settlement|seat|region|island|district|prefecture|county/i,
  "a famous landmark": /./,
  "a famous food or drink": /dish|food|cheese|bread|dessert|soup|drink|beverage|pastry|sauce|cake|wine|liquor|spirit|noodle|rice|meat|sausage|snack|stew|salad|cuisine|sandwich|pie|confection|cocktail|tea|coffee|beer|pasta|dumpling|pancake|chocolate|condiment|meal|breakfast|ham|curry|fried|roast|baked|sweet|roll|egg|potato|chicken|beef|pork|lamb|fish|seafood|flatbread|ice cream|custard|pudding|waffle|biscuit|cookie|kebab|appetizer|taco|pizza|sushi|omelette|fondue|fruit|vegetable|juice|soda|milk|yogurt|candy|brand|liqueur|whisk|vodka|rum|gin\b|tequila|brandy|cider|lemonade|porridge|cereal|dip|paste|spread|syrup|jam|butter|grain|bean|nut|tart|bun|cracker|doughnut|donut|crisp|chip|pickle|marinade|smoothie|shake|ferment/i,
  "a sport": /sport|game|martial|racing|race|discipline|athletic|competition|combat|skating|skiing|swimming|riding|activity|exercise|event|wrestling|fighting|climbing|surfing|sailing|diving|shooting|archery|hunting|fishing/i,
  "a car maker": /car|auto|vehicle|manufactur|marque|brand|motor|company|subsidiary|division|corporation|maker/i,
  "a Formula 1 driver": /racing driver|driver|formula|racer|motorsport/i,
  "a classic toy": /toy|game|doll|puzzle|figure|construction|brand|ball|kite|puppet|play|card|board|model|vehicle|line|product|set|gadget|device|object|marble|top\b|hoop|rope|block/i,
  // The place itself is the better article: players connect wine regions through more than wine.
  "a wine region": /wine|appellation|\bAVA\b|viticult|vineyard|region|valley|county|province|commune|town|city|state|island|area|department|département|district|village|comarca|peninsula|hills|territory/i,
  "a famous diary or memoir": /memoir|diary|diaries|autobiograph|book|journal|account|biograph|non-?fiction|essay|letters|testimony|narrative|work by|writing/i,
  "a mythical creature": /myth|legend|folklore|creature|monster|spirit|deity|being|beast|giant|fairy|demon|serpent|dragon|horse|bird|god|figure|undead|humanoid|race of|people|entity|cryptid|fictional|fable|apparition/i,
  "a supercar": /car|automobile|vehicle|sports|supercar|hypercar|manufactur|grand tourer|coup[eé]|roadster|model|marque|brand|company/i,
  "a chemical element": /chemical element|element/i,
  "a classical composer": /composer|musician|pianist|conductor|songwriter|organist|violinist/i,
  "a famous painting": /painting|portrait|fresco|artwork|mural|triptych|work of art|art|series|canvas|picture|panel|altarpiece|print|woodblock|ukiyo|by /i,
  "a space mission": /mission|spacecraft|space|probe|rover|satellite|telescope|flight|lander|observatory|station|program|orbiter|launch|crew|vehicle|shuttle|capsule|module/i,
  "a film director": /director|filmmaker|film|animator|screenwriter/i,
  "a U.S. president": /president/i,
};
const WRONG = /disambiguation|surname|given name|\balbum\b|\bsong\b|\bsingle\b|\bband\b|television|tv series|video game|episode|magazine|newspaper|topics referred to/i;
const QUALIFIERS = {
  "a famous food or drink": [" (food)", " (dish)", " (drink)", " (beverage)"],
  "a sport": [" (sport)"],
  "a car maker": [" (company)", " Motors", " Automobiles", " Cars", " (automobile)", " Motor Company"],
  "a Formula 1 driver": [" (racing driver)"],
  "a classic toy": [" (toy)", " (game)"],
  "a wine region": [" wine", " (wine region)", " wine region", " AVA", " (wine)"],
  "a famous diary or memoir": [" (memoir)", " (book)", " (diary)", " (autobiography)", " (Wiesel book)"],
  "a mythical creature": [" (mythology)", " (legendary creature)", " (folklore)", " (creature)", " (mythical creature)"],
  "a supercar": [" (automobile)", " (car)", " (company)"],
  "a chemical element": [" (element)"],
  "a classical composer": [" (composer)"],
  "a famous painting": [" (painting)"],
  "a space mission": [" (spacecraft)", " (mission)", " (satellite)"],
  "a film director": [" (director)", " (filmmaker)"],
  "a U.S. president": [],
};

const overrides = readJson(join(here, "overrides.json"), {});
const { tiles } = await loadTiles();
const outFile = join(here, "titles.json");
const redo = process.argv.includes("--redo");
const out = redo ? {} : readJson(outFile, {});
const save = () => writeJson(outFile, Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : 1))), true);

const summary = async title => {
  const s = await rest("page/summary/" + pagePath(title));
  return s && { title: s.titles ? s.titles.canonical.replace(/_/g, " ") : s.title, type: s.type, description: s.description || "" };
};
const fits = (s, kind) => s && s.type === "standard" && (FITS[kind] || /./).test(s.description) && !WRONG.test(s.description);

// Redo answers not yet mapped or left unmatched, and answers whose override changed.
const todo = tiles.filter(t => { const r = out[t.key]; return !r || r.how === "none" || (r.override || "") !== (overrides[t.name] || ""); });
console.log(todo.length + " answers to map");
let done = 0;
const started = Date.now();
await pool(todo, 2, async t => {
  let pick = null, how = "";
  if (overrides[t.name]) {
    const s = await summary(overrides[t.name]);
    if (s && s.type !== "disambiguation") { pick = s; how = "override"; }
  }
  const plain = pick ? null : await summary(t.name);
  if (!pick && fits(plain, t.kind)) { pick = plain; how = "name"; }
  // Wikipedia titles are case-sensitive after the first letter: "Green Curry" is "Green curry".
  const lower = t.name[0] + t.name.slice(1).toLowerCase();
  const sentence = pick || lower === t.name ? null : await summary(lower);
  if (!pick && fits(sentence, t.kind)) { pick = sentence; how = "name"; }
  for (const q of pick ? [] : QUALIFIERS[t.kind] || []) {
    const s = await summary(t.name + q);
    if (fits(s, t.kind)) { pick = s; how = "qualified"; break; }
  }
  const fallback = [plain, sentence].find(s => s && s.type === "standard");
  if (!pick && fallback) { pick = fallback; how = "unchecked"; }
  out[t.key] = { name: t.name, kind: t.kind, title: pick ? pick.title : null, description: pick ? pick.description : plain ? plain.type : "missing", how: pick ? how : "none", ...(overrides[t.name] ? { override: overrides[t.name] } : {}) };
  if (++done % 100 === 0) { save(); console.log(done + "/" + todo.length + " after " + Math.round((Date.now() - started) / 1000) + "s"); }
});

save();
const rows = Object.values(out);
const review = rows.filter(r => r.how === "unchecked" || r.how === "none" || r.how === "qualified");
writeFileSync(join(dataDir, "resolve-review.txt"), review.map(r => r.how.padEnd(10) + r.kind.padEnd(26) + r.name + " -> " + r.title + " :: " + r.description).sort().join("\n") + "\n");
const counts = {};
for (const r of rows) counts[r.how] = (counts[r.how] || 0) + 1;
console.log("\n" + rows.length + " tiles: " + JSON.stringify(counts) + "; review list in wiki/data/resolve-review.txt");
