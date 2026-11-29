# Tile Connection Judge

A three-phase browser game.

1. **Answer.** Six questions, one at a time, 20 seconds each. Answers must be in the question's answer bank: close misspellings are corrected, anything else is refused.
2. **Arrange.** Drag the six answer tiles into a loop, 30 seconds.
3. **Score.** Every pair of neighbors in the loop is scored 0 to 100 for how strongly the two are *connected*, with a one-line reason. The game score is the sum of the six links.

Play: https://justinthebutton.github.io/connected.github.io/ (once GitHub Pages and the scoring proxy below are set up).

## How it fits together

| Path | What it is |
| --- | --- |
| `src/game.html` | The game. The only file to edit: questions, answer bank, judge rules, timers, seed. Also published as a Claude artifact. |
| `index.html` | The GitHub Pages site, **built** from `src/game.html`. Do not edit by hand. |
| `worker/` | The scoring proxy, a Cloudflare Worker. It holds the Anthropic API key, asks Claude to judge pairs, and caches every score for everyone. |
| `build.mjs` | Builds `index.html` and `worker/src/generated.js` from `src/game.html`. |
| `dev.mjs` | Runs the site and the proxy on this computer with made-up scores. |

A static site cannot hold an API key, so the page sends pairs to the proxy. The proxy only accepts tiles that are in the answer bank, only from the sites in `ALLOWED_ORIGINS`, and judges at most `DAILY_NEW_PAIRS` new pairs a day. A pair's first score is cached and final.

Current Claude models do not accept a temperature setting, so "temperature 0" is replaced by the cache plus rules that ask for consistent judging.

## Set up the scoring proxy (once)

You need a free Cloudflare account and an Anthropic API key.

```bash
cd worker
npm install
npx wrangler login
npx wrangler kv namespace create SCORES
```

Paste the `id` that last command prints into `worker/wrangler.toml` (replacing `PASTE_KV_NAMESPACE_ID_HERE`), then:

```bash
npx wrangler secret put ANTHROPIC_API_KEY
npx wrangler deploy
```

`deploy` prints the proxy's address, like `https://tile-connection-judge.<you>.workers.dev`. Point the site at it and publish:

```bash
cd ..
node build.mjs --endpoint https://tile-connection-judge.<you>.workers.dev
git add -A && git commit -m "Connect the scoring proxy" && git push
```

## Turn on GitHub Pages (once)

Repository **Settings → Pages → Build and deployment**: source "Deploy from a branch", branch `main`, folder `/ (root)`.

## Changing the game

Edit `src/game.html`, then:

```bash
node build.mjs
node worker/test.mjs
```

Commit and push to update the site. If you changed the answer bank or the judge rules, also redeploy the proxy (`cd worker && npx wrangler deploy`), because it carries its own copy of both. Raise `JUDGE_VERSION` when the rules change so old scores are not reused.

To try changes locally: `node dev.mjs`, then open http://localhost:4173. Scores are made up unless `ANTHROPIC_API_KEY` is set in the environment.
