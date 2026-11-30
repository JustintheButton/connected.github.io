// The one place that talks to the judge model: an open model run by Cloudflare Workers AI,
// reached through the `AI` binding in wrangler.toml. It needs no API key and uses the
// account's free daily allowance; when that runs out, calls fail instead of being billed.
import { JUDGE_RULES, BANDS, TILE_KINDS, normTile } from "./generated.js";
import { JudgeError } from "./handler.js";

// An open reasoning model. In testing it gave specific, mostly accurate reasons where
// @cf/meta/llama-3.3-70b-instruct-fp8-fast (about three times quicker) made up facts.
const MODEL = "@cf/openai/gpt-oss-120b";

// Extra steering for this model, on top of JUDGE_RULES: without it the reasons come back
// as "no link" and shared themes get scored as if they were real ties.
const GUIDANCE = `Each pair comes with a_is and b_is, the kind of thing each tile is. Use them to pick the right meaning of a name (Phoenix the mythical creature, not the city; Night the memoir, not the time of day).
For each pair, recall what each tile actually is, then find the strongest specific relation between them.
- Only real ties count as defining or strong: a person and the thing they made, drove, wrote, won or belonged to; a product and its maker or home.
- Do not invent ties. If a person never actually used, made or belonged to the other tile, sharing a field, country or theme is loose at most.
- The same narrow kind of thing (two big cats, two Beatles albums) is indirect. The same broad kind (two animals, two cities), a shared trait such as a color, or a word shared by the names is loose. Both being famous is no relation.
- Some pairs come with facts from Wikidata that tie the two together ("Pizza: country of origin Italy", "Both by Hayao Miyazaki"). Use a fact when it is true and fits these tiles; score it by the bands like any other relation. A fact about a whole country or era is a loose theme at most.
The reason must be one sentence of 8 to 20 words. Name the specific relation when there is one. When there is none, say what each tile is and that nothing relates them. Never answer with just "no link".`;

const RESULT_SCHEMA = {
  type: "object",
  properties: {
    results: {
      type: "array",
      items: {
        type: "object",
        properties: {
          a: { type: "string" },
          b: { type: "string" },
          band: { type: "string", enum: BANDS.map(band => band.id) },
          score: { type: "integer" },
          reason: { type: "string" },
        },
        required: ["a", "b", "band", "score", "reason"],
      },
    },
  },
  required: ["results"],
};

// Workers AI models answer in a few shapes: {response: object | string}, an OpenAI-style
// {choices: [{message: {content}}]}, or a Responses-style {output: [{content: [{text}]}]}.
function textOf(out) {
  if (!out) return "";
  if (typeof out === "string") return out;
  if (typeof out.response === "string") return out.response;
  if (typeof out.output_text === "string") return out.output_text;
  const choice = out.choices && out.choices[0];
  if (choice && choice.message && typeof choice.message.content === "string") return choice.message.content;
  if (Array.isArray(out.output)) {
    return out.output.filter(item => item && item.type === "message" && Array.isArray(item.content))
      .flatMap(item => item.content).filter(part => part && typeof part.text === "string").map(part => part.text).join("");
  }
  return "";
}
function readModelOutput(out) {
  let parsed = out && typeof out.response === "object" ? out.response : null;
  if (!parsed) {
    const text = textOf(out);
    const start = text.search(/[{[]/), end = Math.max(text.lastIndexOf("}"), text.lastIndexOf("]"));
    if (start >= 0 && end > start) { try { parsed = JSON.parse(text.slice(start, end + 1)); } catch (e) { parsed = null; } }
  }
  const results = Array.isArray(parsed) ? parsed : parsed && parsed.results;
  return Array.isArray(results) && results.length ? results : null;
}
function describe(out) {
  try { return (out && typeof out === "object" ? "keys=" + Object.keys(out).join(",") + " " : "") + JSON.stringify(out).slice(0, 400); }
  catch (e) { return "unprintable output"; }
}

export function createJudge(env) {
  /**
   * pairs: [{a, b}] of bank spellings. Resolves with [{a, b, band, score, reason}].
   * The model takes a few seconds per pair, so the pairs are split into small groups that are
   * judged at the same time. Smaller groups are quicker but spend more of the daily allowance,
   * because every call carries the full rules.
   */
  return async function judge(pairs) {
    const size = Math.max(1, Number(env.JUDGE_PAIRS_PER_CALL || 0) || 1);
    const groups = [];
    for (let i = 0; i < pairs.length; i += size) groups.push(pairs.slice(i, i + size));
    const settled = await Promise.allSettled(groups.map(judgeGroup));
    const results = settled.flatMap(r => (r.status === "fulfilled" ? r.value : []));
    // Whatever was judged is kept; the call only fails when nothing came back.
    if (!results.length) throw settled.find(r => r.status === "rejected").reason;
    return results;
  };

  async function judgeGroup(pairs) {
    if (!env.AI) { console.error("The AI binding is missing from wrangler.toml"); throw new JudgeError("proxy_misconfigured", 500); }
    // Each tile goes with the kind of thing it is, so "Phoenix" is read as the creature, not the city.
    const kind = name => TILE_KINDS.get(normTile(name)) || "unknown";
    const lines = pairs.map(p => JSON.stringify({ a: p.a, a_is: kind(p.a), b: p.b, b_is: kind(p.b), ...(p.facts ? { facts: p.facts } : {}) })).join("\n");
    const request = {
      messages: [
        { role: "system", content: JUDGE_RULES },
        { role: "user", content: "Score each of these " + pairs.length + " pairs.\n\n" + GUIDANCE + "\n\nReturn JSON with a \"results\" array holding one object per pair, in the order given, with a and b copied exactly, the band, an integer score inside that band, and the reason.\n\nPairs:\n" + lines },
      ],
      response_format: { type: "json_schema", json_schema: RESULT_SCHEMA },
      temperature: 0,
      // Room for the model to reason as well as answer.
      max_tokens: Number(env.JUDGE_MAX_TOKENS || 0) || 1500 + 300 * pairs.length,
    };
    // Reasoning models think before answering; a lower effort is much quicker.
    if (env.JUDGE_REASONING) request.reasoning = { effort: env.JUDGE_REASONING };
    let lastError = "judge_bad_json", detail = "";
    // The model can miss the schema now and then; one more try usually fixes it.
    for (let attempt = 0; attempt < 2; attempt++) {
      let out;
      try { out = await env.AI.run(env.JUDGE_MODEL || MODEL, request); }
      catch (error) {
        const message = String((error && error.message) || error);
        console.error("Workers AI error:", message);
        detail = message.slice(0, 400);
        if (/neuron|allocation|quota|rate limit|too many requests|429/i.test(message)) throw new JudgeError("rate_limited", 429);
        if (/json mode/i.test(message)) { lastError = "judge_bad_json"; continue; }
        const failure = new JudgeError("judge_unavailable", 502);
        failure.detail = detail;
        throw failure;
      }
      const results = readModelOutput(out);
      if (results) return results;
      detail = describe(out);
    }
    console.error("Judge output was not usable:", detail);
    const failure = new JudgeError(lastError, 502);
    failure.detail = detail;
    throw failure;
  }
}
