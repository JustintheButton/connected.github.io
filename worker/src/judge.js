// The one place that talks to Claude.
import Anthropic from "@anthropic-ai/sdk";
import { JUDGE_RULES, BANDS } from "./generated.js";
import { JudgeError } from "./handler.js";

const MODEL = "claude-opus-5-5";

// Strict JSON: the API only returns output that fits this schema.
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
        additionalProperties: false,
      },
    },
  },
  required: ["results"],
  additionalProperties: false,
};

export function createJudge(env) {
  let client = null;

  /** pairs: [{a, b}] of bank spellings. Resolves with [{a, b, band, score, reason}]. */
  return async function judge(pairs) {
    if (!env.ANTHROPIC_API_KEY) { console.error("ANTHROPIC_API_KEY secret is not set"); throw new JudgeError("proxy_misconfigured", 500); }
    client = client || new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
    const lines = pairs.map(p => JSON.stringify({ a: p.a, b: p.b })).join("\n");
    let response;
    try {
      // No temperature: current Claude models reject sampling settings. Low effort and the
      // schema keep the judge quick and well-formed; the cache makes each first score final.
      // `fallbacks` lets the API hand a declined request to another model inside the same call.
      response = await client.beta.messages.create({
        model: env.JUDGE_MODEL || MODEL,
        max_tokens: 16000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        system: JUDGE_RULES,
        output_config: {
          effort: env.JUDGE_EFFORT || "low",
          format: { type: "json_schema", schema: RESULT_SCHEMA },
        },
        messages: [{
          role: "user",
          content: "Score each of these pairs. Return one result per pair, in the order given, with a and b copied exactly and a one-line reason under 140 characters.\n\nPairs:\n" + lines,
        }],
      });
    } catch (error) {
      if (error instanceof Anthropic.RateLimitError) throw new JudgeError("rate_limited", 429);
      if (error instanceof Anthropic.AuthenticationError) { console.error("Claude rejected the API key"); throw new JudgeError("proxy_misconfigured", 500); }
      if (error instanceof Anthropic.BadRequestError) { console.error("Claude rejected the request:", error.message); throw new JudgeError("judge_bad_request", 502); }
      if (error instanceof Anthropic.APIError) { console.error("Claude API error", error.status, error.message); throw new JudgeError("judge_unavailable", 502); }
      console.error("Could not reach Claude:", error);
      throw new JudgeError("judge_unreachable", 502);
    }
    if (response.stop_reason === "refusal") throw new JudgeError("judge_refused", 422);
    if (response.stop_reason === "max_tokens") throw new JudgeError("judge_truncated", 502);
    const text = response.content.filter(block => block.type === "text").map(block => block.text).join("");
    let parsed;
    try { parsed = JSON.parse(text); } catch (e) { throw new JudgeError("judge_bad_json", 502); }
    return parsed && Array.isArray(parsed.results) ? parsed.results : [];
  };
}
