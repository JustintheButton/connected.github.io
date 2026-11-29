// Checks that the answers players most often type are accepted, using the game's own matching.
// bank/common-answers.json lists, per question, answers written without looking at the bank
// ("Yorktown", "Cats", "Einstein"). A refusal there is the worst thing the bank can do.
//   node bank/check-common.mjs            prints every refused answer, by question
//   node bank/check-common.mjs --hints    also writes the HINTS block of src/game.html: per
//                                         question, the first three common answers the game
//                                         accepts as typed, shown faded under the question
import { readFileSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dataDir } from "../wiki/lib.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(join(here, "..", "src/game.html"), "utf8");
const cut = n => src.slice(src.indexOf("/* " + n + "-START */"), src.indexOf("/* " + n + "-END */"));
const file = join(dataDir, "game-match.mjs");
writeFileSync(file, cut("SETTINGS") + "\n" + cut("BANK") + "\n" + cut("PURE") + "\nexport { ANSWER_BANK, buildIndex, matchAnswer };\n");
const { ANSWER_BANK, buildIndex, matchAnswer } = await import(pathToFileURL(file).href + "?t=" + Date.now());

const common = JSON.parse(readFileSync(join(here, "common-answers.json"), "utf8"));
let tried = 0, refused = 0;
const unknown = [], hints = {};
for (const [q, answers] of Object.entries(common)) {
  if (!ANSWER_BANK[q]) { unknown.push(q); continue; }
  const index = buildIndex(ANSWER_BANK[q]);
  const miss = answers.filter(a => !matchAnswer(index, a));
  tried += answers.length; refused += miss.length;
  if (miss.length) console.log(q + ": " + miss.join(", "));
  // Hints: spelled as players type them, accepted without correction, one per tile.
  const tilesUsed = new Set();
  hints[q] = answers.filter(a => {
    const m = matchAnswer(index, a);
    if (!m || m.fixed || tilesUsed.has(m.name)) return false;
    tilesUsed.add(m.name);
    return true;
  }).slice(0, 3);
}
if (unknown.length) console.log("\nnot in the bank: " + unknown.join("; "));
console.log(`\n${refused} of ${tried} common answers refused`);

if (process.argv.includes("--hints")) {
  const START = "/* HINTS-START */", END = "/* HINTS-END */";
  const block = START + "\n// Three common answers per question, shown faded under it. Written by bank/check-common.mjs --hints\n// from bank/common-answers.json; questions not listed show their first three answers.\nconst ANSWER_HINTS = {\n" +
    Object.entries(hints).filter(([, h]) => h.length).map(([q, h]) => "  " + JSON.stringify(q) + ": " + JSON.stringify(h) + ",").join("\n") + "\n};\n" + END + "\n";
  let game = readFileSync(join(here, "..", "src/game.html"), "utf8");
  if (game.includes(START)) game = game.slice(0, game.indexOf(START)) + game.slice(game.indexOf(END) + END.length + 1);
  const at = game.indexOf("/* BANK-END */");
  writeFileSync(join(here, "..", "src/game.html"), game.slice(0, at) + block + game.slice(at));
  console.log(`wrote hints for ${Object.values(hints).filter(h => h.length).length} questions`);
}
