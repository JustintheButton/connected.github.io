# Tile Connection Judge

A three-phase browser game.

There are two modes. **Easy** asks the same six everyday questions every game, and their answers connect readily. **Hard** is the regular game: six questions from the rest of the bank, each from a different category, with a new set every game. A link ending in `?mode=hard` puts hard first. A link ending in `?seed=N` deals the hard set for seed N, and a hard game's "Copy result" text includes that link, so friends can play the same questions.

1. **Answer.** Six questions, one at a time, 20 seconds each. Answers must be in the question's answer bank: close misspellings are corrected, anything else is refused.
2. **Arrange.** Drag the six answer tiles into a loop, 30 seconds.
3. **Score.** Every pair of neighbors in the loop is scored 0 to 100 for how strongly the two are *connected*, with a one-line reason. The game score is the sum of the six links.

Play: https://justinthebutton.github.io/connected.github.io/

## How it fits together

| Path | What it is |
| --- | --- |
| `src/game.html` | The game. The only file to edit: questions (`EASY_QUESTIONS` is easy mode; set `QUESTION_SEED` to a number to fix the hard set instead of dealing a new one each game), answer bank, judge rules, timers, seed. Also published as a Claude artifact, where Claude is the judge. |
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

## Wikipedia link filter

Most pairs in a game have nothing to do with each other, and judging them still costs model calls. So before calling the model, the proxy checks a table built offline from Wikipedia. Each answer is mapped to its article, and a pair is sent to the model only if one article links to the other, or the two link to enough of the same less common articles. Every other pair gets a score of 3 with the reason "No real connection" straight away, without using the cache or the daily allowance.

"Enough" is a threshold on how much of their links two articles share, weighted toward rarer links and adjusted for article size. Pairs of two easy-mode answers use 0.004, because big everyday articles (countries, cities) share many links by chance; all other pairs use 0.002. On the calibration pairs in `wiki/calibration/` (scores are one person's judgment):

| Mode | Pairs that still reach the model | Real connections (scored 40+) wrongly ruled out |
| --- | --- | --- |
| Easy | 12% | 2 of 65 (Denver / Ice Hockey, Germany / Football) |
| Hard | 9% | 3 of 50 (Peter Jackson / Troll, Voyager 1 / Jimmy Carter, Dragon / Crew Dragon Demo-2) |

Loose connections (scored 15 to 39) fare worse: 13 of the 22 reach the model, and the rest score 3.

The table is `worker/src/linkdata.js`: one bit per pair of answers, about 440 KB. Answers added to the bank after the table was built are always sent to the model. To turn the filter off, set `LINK_FILTER = "0"` in `worker/wrangler.toml` and redeploy.

To rebuild the table after changing the answer bank (run from the repository root):

```bash
node wiki/1-resolve.mjs
node wiki/2-links.mjs
node wiki/3-calibrate.mjs
node wiki/4-table.mjs 0.004 0.002
node worker/test.mjs
```

1. Maps answers to articles, skipping answers already mapped. Fix wrong matches in `wiki/overrides.json`; the ones worth checking are listed in `wiki/data/resolve-review.txt`.
2. Downloads each article's links into `wiki/data/`, which is not committed. It takes about 15 minutes for the whole bank. Wikipedia allows 200 requests a minute to clients whose User-Agent gives contact details (the scripts send this repository's URL), and only 10 a minute otherwise.
3. Shows, for a range of thresholds, how many pairs still reach the model and which known connections would be wrongly ruled out. The reference scores it compares against were written before the link data was looked at.
4. Writes the table for the chosen easy and hard thresholds.

Then redeploy the proxy.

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
