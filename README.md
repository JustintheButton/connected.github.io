# Tile Connection Judge

A three-phase browser game.

There are two modes. **Easy** asks six everyday questions whose answers connect readily. **Hard** is the regular game: six questions drawn from the rest of the bank by a seed. A link ending in `?mode=hard` puts hard first.

1. **Answer.** Six questions, one at a time, 20 seconds each. Answers must be in the question's answer bank: close misspellings are corrected, anything else is refused.
2. **Arrange.** Drag the six answer tiles into a loop, 30 seconds.
3. **Score.** Every pair of neighbors in the loop is scored 0 to 100 for how strongly the two are *connected*, with a one-line reason. The game score is the sum of the six links.

Play: https://justinthebutton.github.io/connected.github.io/

## How it fits together

| Path | What it is |
| --- | --- |
| `src/game.html` | The game. The only file to edit: questions (`EASY_QUESTIONS` is easy mode; `QUESTION_SEED` picks the hard set), answer bank, judge rules, timers, seed. Also published as a Claude artifact, where Claude is the judge. |
| `index.html` | The GitHub Pages site, **built** from `src/game.html`. Do not edit by hand. |
| `worker/` | The scoring proxy, a Cloudflare Worker. It asks an AI model to judge pairs and caches every score for everyone. |
| `build.mjs` | Builds `index.html` and `worker/src/generated.js` from `src/game.html`. |
| `dev.mjs` | Runs the site and the proxy on this computer with made-up scores. |

The site sends pairs to the proxy at `https://tile-connection-judge.tile-connection-judge-proxy.workers.dev`. The proxy only accepts tiles that are in the answer bank and only from the sites in `ALLOWED_ORIGINS`. A pair's first score is cached and final.

## The judge costs nothing

The judge is an open model (`@cf/openai/gpt-oss-120b`) run by Cloudflare Workers AI, at temperature 0. There is no API key. Cloudflare gives 10,000 "neurons" a day free, resetting at 00:00 UTC; on the free plan, calls fail when that runs out rather than being billed. A game whose pairs have never been judged uses a few hundred neurons (an estimate), so expect a few dozen brand-new games a day. Pairs already in the cache cost nothing.

Settings live in `worker/wrangler.toml`:

- `JUDGE_MODEL`: the model. `@cf/meta/llama-3.3-70b-instruct-fp8-fast` is about three times quicker but made up facts in testing.
- `CACHE_VERSION`: raise it when the model or the judge's instructions change, so cached scores are redone.
- `JUDGE_PAIRS_PER_CALL`: pairs per model call. Calls run side by side, so `1` is quickest (about 9 seconds for 5 new pairs, against 18 in one call) but uses more of the allowance, because every call repeats the rules.
- `DAILY_NEW_PAIRS`: most new pairs judged per day.
- `JUDGE_DEBUG`: set to `"1"` to see why a judge call failed.

## Deploying the proxy

```bash
cd worker
npm install
npx wrangler login
npx wrangler deploy
```

## Changing the game

Edit `src/game.html`, then:

```bash
node build.mjs
node worker/test.mjs
```

Commit and push to update the site. If you changed the answer bank or the judge rules, also redeploy the proxy, because it carries its own copy of both. Raise `JUDGE_VERSION` when the rules change so old scores are not reused.

To try changes locally: `node dev.mjs`, then open http://localhost:4173. Scores there are made up.
