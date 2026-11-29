// Cloudflare Worker entry: the scoring proxy for the GitHub-hosted game.
import { handle } from "./handler.js";
import { createJudge } from "./judge.js";

export default {
  async fetch(request, env) {
    return handle(request, env, createJudge(env));
  },
};
