// Checks a hand-written answer batch: node bank/hand/validate.mjs <batch number>
// Prints problems and exits non-zero until the file is clean.
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const n = process.argv[2];
const batches = JSON.parse(readFileSync(join(here, "batches.json"), "utf8"));
if (!batches[n]) { console.error("usage: node bank/hand/validate.mjs <1-" + Object.keys(batches).length + ">"); process.exit(2); }
const file = join(here, "batch-" + n + ".json");
if (!existsSync(file)) { console.error("missing " + file); process.exit(1); }

const norm = s => String(s).normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^\p{L}\p{N}+#]+/gu, " ").trim();
const problems = [];
let data;
try { data = JSON.parse(readFileSync(file, "utf8")); } catch (e) { console.error("not valid JSON: " + e.message); process.exit(1); }
for (const q of batches[n]) if (!data[q]) problems.push("missing question: " + q);
for (const q of Object.keys(data)) if (!batches[n].includes(q)) problems.push("unexpected key (spell questions exactly as given): " + q);
for (const [q, bank] of Object.entries(data)) {
  if (typeof bank.surnames !== "boolean") problems.push(q + ": surnames must be true or false");
  if (!Array.isArray(bank.answers) || !bank.answers.length) { problems.push(q + ": no answers"); continue; }
  const seen = new Map();
  bank.answers.forEach((a, i) => {
    const where = q + " #" + (i + 1);
    if (!a || typeof a.name !== "string" || !a.name.trim()) return problems.push(where + ": name missing");
    if (a.wiki !== null && (typeof a.wiki !== "string" || !a.wiki.trim())) problems.push(where + " (" + a.name + "): wiki title missing");
    if (!Array.isArray(a.aliases) || a.aliases.some(x => typeof x !== "string")) problems.push(where + " (" + a.name + "): aliases must be an array of strings");
    for (const s of [a.name, ...(a.aliases || [])]) {
      const k = norm(s);
      if (!k) { problems.push(where + ": empty name or alias"); continue; }
      if (seen.has(k) && seen.get(k) !== i) problems.push(q + ": \"" + s + "\" is used by both #" + (seen.get(k) + 1) + " and #" + (i + 1));
      seen.set(k, i);
    }
  });
}
if (problems.length) { console.log(problems.length + " problem(s):\n" + problems.join("\n")); process.exit(1); }
console.log("batch " + n + " is clean: " + Object.entries(data).map(([q, b]) => q.replace(/^Name (a |an |the )?/, "") + " " + b.answers.length).join(", "));
