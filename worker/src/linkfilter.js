// The Wikipedia link filter: answer pairs whose articles neither link to each other nor share
// much are scored as unrelated without asking the LLM. The table comes from linkdata.js, built
// offline by wiki/4-table.mjs; it holds one bit per pair of answers, in the order of `keys`.

// What a filtered pair gets. "None" band; the score sits where the judge puts unrelated pairs.
export const FILTERED_SCORE = 3;
export const FILTERED_REASON = "No real connection: their Wikipedia articles don't link to each other or overlap much.";

// Base64 to bytes. Buffer (nodejs_compat) takes well under a millisecond for the whole table;
// the atob loop is the fallback (about 2 ms). Avoid Uint8Array.from(atob(...), fn): about 13 ms,
// more than a free-plan request's CPU budget.
function decode(b64) {
  if (typeof Buffer !== "undefined") return new Uint8Array(Buffer.from(b64, "base64"));
  const s = atob(b64), out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

// Built once when the Worker starts (handler.js calls this at module load), not per request.
export function makeLinkFilter(data) {
  if (!data || !Array.isArray(data.keys) || data.keys.length < 2 || typeof data.bits !== "string") return null;
  const index = new Map(data.keys.map((k, i) => [k, i]));
  const n = data.keys.length;
  const bytes = decode(data.bits);
  return {
    info: data.info || {},
    // false only when both answers are in the table and their pair's bit is off. Answers added to
    // the bank after the table was built are always judged.
    plausible(keyA, keyB) {
      let i = index.get(keyA), j = index.get(keyB);
      if (i === undefined || j === undefined || i === j) return true;
      if (i > j) [i, j] = [j, i];
      const bit = (i * (2 * n - i - 1)) / 2 + (j - i - 1);
      return ((bytes[bit >> 3] >> (bit & 7)) & 1) === 1;
    },
  };
}
