// Checks that the answers players most often type are accepted, using the game's own matching.
// bank/common-answers.json lists, per question, answers written without looking at the bank
// ("Yorktown", "Cats", "Einstein"). A refusal there is the worst thing the bank can do.
//   node bank/check-common.mjs            prints every refused answer, by question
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
const unknown = [];
for (const [q, answers] of Object.entries(common)) {
  if (!ANSWER_BANK[q]) { unknown.push(q); continue; }
  const index = buildIndex(ANSWER_BANK[q]);
  const miss = answers.filter(a => !matchAnswer(index, a));
  tried += answers.length; refused += miss.length;
  if (miss.length) console.log(q + ": " + miss.join(", "));
}
if (unknown.length) console.log("\nnot in the bank: " + unknown.join("; "));
console.log(`\n${refused} of ${tried} common answers refused`);
