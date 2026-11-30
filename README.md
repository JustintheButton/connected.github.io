# Relatable

A three-phase browser game.

There are two modes. **Easy** asks the same six everyday questions every game, and their answers connect readily. **Hard** is the regular game: six questions from the rest of the bank, each from a different category, with a new set every game. Random categories rarely link, so hard deals 20 random sets and keeps the one whose answers can make the best-linked loop (how well two questions link is measured on the Wikipedia link data by `bank/question-links.mjs`). With five seconds left, a question shows three common answers, faded, for players who are stuck. A link ending in `?mode=hard` puts hard first. A link ending in `?seed=N` deals the hard set for seed N, and a hard game's "Copy result" text includes that link, so friends can play the same questions.

1. **Answer.** Six questions, one at a time, 20 seconds each. Answers must be in the question's answer bank: close misspellings are corrected, anything else is refused.
2. **Arrange.** Drag the six answer tiles into a loop, 30 seconds.
3. **Score.** Every pair of neighbors in the loop is scored 0 to 100 for how strongly the two are *related*, in any way: a shared history, place or theme, the same kind of thing, a shared trait, or a word their names share. Each link gets a one-line reason. Names that share a word ("Goodnight Moon" and "Moonlight", "Golden Gate Bridge" and "Cambridge"), sound alike ("Greece" and "Grease") or rhyme ("Boston" and "Austin") always score at least a loose link (`WORDPLAY_SCORE` in `src/game.html`; see [Wordplay and sound-alikes](#wordplay-and-sound-alikes)). The game score is the sum of the six links' points.

Play: https://justinthebutton.github.io/connected.github.io/

## How it fits together

| Path | What it is |
| --- | --- |
| `src/game.html` | The game. The only file to edit: questions (`EASY_QUESTIONS` is easy mode; set `QUESTION_SEED` to a number to fix the hard set instead of dealing a new one each game), answer bank, judge rules, timers, seed. Also published as a Claude artifact, where Claude is the judge. |
| `index.html` | The GitHub Pages site, **built** from `src/game.html`. Do not edit by hand. |
| `worker/` | The scoring proxy, a Cloudflare Worker. It asks an AI model to judge pairs and caches every score for everyone. |
| `build.mjs` | Builds `index.html` and `worker/src/generated.js` from `src/game.html`. |
| `dev.mjs` | Runs the site and the proxy on this computer with made-up scores. |
| `og/` | The picture a shared link shows (`relatable.png`), drawn from `card.html`. After changing the card, run `node og/render.mjs` (needs Google Chrome), then `node build.mjs`. |

The site sends pairs to the proxy at `https://tile-connection-judge.tile-connection-judge-proxy.workers.dev`. The proxy only accepts tiles that are in the answer bank and only from the sites in `ALLOWED_ORIGINS`. A pair's first score is cached and final.

## The judge costs nothing

The judge is an open model (`@cf/openai/gpt-oss-120b`) run by Cloudflare Workers AI, at temperature 0. There is no API key. Cloudflare gives 10,000 "neurons" a day free, resetting at 00:00 UTC; on the free plan, calls fail when that runs out rather than being billed. A game whose pairs have never been judged uses a few hundred neurons (an estimate), so expect a few dozen brand-new games a day. Pairs already in the cache cost nothing.

Settings live in `worker/wrangler.toml`:

- `JUDGE_MODEL`: the model. `@cf/meta/llama-3.3-70b-instruct-fp8-fast` is about three times quicker but made up facts in testing.
- `CACHE_VERSION`: raise it when the model or the judge's instructions change, so cached scores are redone.
- `JUDGE_PAIRS_PER_CALL`: pairs per model call. Calls run side by side, so `1` is quickest (about 9 seconds for 5 new pairs, against 18 in one call) but uses more of the allowance, because every call repeats the rules.
- `DAILY_NEW_PAIRS`: most new pairs judged per day.
- `JUDGE_DEBUG`: set to `"1"` to see why a judge call failed.

## The answer bank

A question is only dealt when it has an answer list. The lists come from three places:

- **Kept by hand in `src/game.html`** (`ANSWER_BANK`): the original lists, including all of easy mode.
- **Written by hand in `bank/hand/batch-N.json`**: everyday and loosely defined questions ("Name something found in a toolbox", "Name a movie villain"). `node bank/hand/validate.mjs N` checks a batch; `node bank/titles.mjs` checks every answer's Wikipedia title.
- **Generated from Wikidata** (`bank/wikidata/`): questions with a clear class of answers ("Name a river", "Name a physicist"). `specs.mjs` holds one query per question; answers are ranked by how many Wikipedias have an article about them, as a stand-in for fame. `node bank/wikidata/fetch.mjs` runs the queries, `node bank/wikidata/clean.mjs` turns them into lists and prints a review, and `extra.json` adds or removes answers by hand.

`node bank/merge.mjs` writes the last two into the GENERATED block of `src/game.html`. When one name means different things in different lists (Mercury the planet, Mercury the element), the main meaning keeps the name and the others are renamed after their Wikipedia article ("Mercury (element)"), with the plain name still accepted in their own question. Then rebuild the link data (below).

## Wordplay and sound-alikes

The page itself, not the model, gives a pair at least a loose link (20) when the names echo each other, and says why in the link's reason:

- **A shared word**, or a word of one that starts or ends a longer word of the other: "Goodnight Moon" and "Moonlight", "Finland" and "Land Rover" (`wordplay` in `src/game.html`).
- **Words that sound alike** but are spelled differently: Greece and Grease, Seoul and Soul music, Lion and Lyon, Knight Rider and The Starry Night.
- **Last words that rhyme**, from the last stressed vowel to the end of the word: Boston and Austin, Toast and Ivory Coast, Bahamas and Pajamas.

Sounds come from the [CMU Pronouncing Dictionary](https://github.com/cmusphinx/cmudict) (Copyright (C) 1993-2015 Carnegie Mellon University, BSD licence; the notice is kept with the data in `src/game.html`). `wiki/8-sounds.mjs` looks up every word of every answer name and writes the groups that sound alike or rhyme into the SOUNDS block of `src/game.html` (835 sound-alike groups and 1,326 rhyme groups, 58 KB). The "cot" and "caught" vowels count as one, as in most American accents. On random pairs of answers to different questions, about 1 in 2,500 rhyme (Fondue and Wood glue, Raggedy Ann and Black and Tan) and almost none sound alike, so this rarely changes a game but rewards a player who finds one. The cached judge score is unchanged; the floor is applied when the page shows it.

## Link and meaning filter

Most pairs in a game have nothing to do with each other, and judging them still costs model calls. So before calling the model, the proxy checks them. A pair is sent to the model if one answer's Wikipedia article links to the other's, or the two link to enough of the same less common articles, or the two answers are close in meaning, or Wikidata ties them with a rare fact (all below). Every other pair is scored straight away, without using the cache or the daily allowance: from 0 (their articles share no links) up to 14 for near misses, in proportion to how much they share, with a reason naming the rarest articles both link to ("Barely related: both Wikipedia articles mention Oktoberfest.").

Links every article of a kind carries are ignored when comparing (`wiki/boilerplate.mjs`): citation identifiers and sources such as ISBN or The New York Times, publishers, and fields every infobox of a kind repeats (a species' taxonomy databases, a city's climate table). Two birds both linking "Bird" are only the same kind of thing, a loose relation, so that link alone should not send a pair to the judge.

"Enough" is a threshold on how much of their links two articles share, weighted toward rarer links and adjusted for article size. Pairs of two easy-mode answers use 0.003, because big everyday articles (countries, cities) share many links by chance; all other pairs use 0.002. Measured on 20,000 random pairs of answers to different questions per mode, and on the calibration pairs in `wiki/calibration/` (their scores are one person's judgment):

| Mode | Pairs that still reach the model | Real connections (scored 40+) wrongly ruled out |
| --- | --- | --- |
| Easy | 19% | 1 of 65 (Denver / Ice Hockey) |
| Hard | 8% | 4 of 50 (Voyager 1 / Jimmy Carter, Peter Jackson / Elf, Peter Jackson / Troll, Dragon / Crew Dragon Demo-2) |

Loose connections (scored 15 to 39) fare worse: 14 of the 22 reach the model, and the rest score about 5. Lowering the hard threshold to 0.001 would only rescue Peter Jackson / Elf, at 14% of pairs reaching the model; the other three pairs' articles share almost nothing.

Wikipedia links miss relations that are about meaning rather than facts: the same kind of thing (Lion and Poodle), shared themes, and names that echo each other (Goodnight Moon and Moonlight). So every answer is also turned into an embedding, a list of numbers that places texts with similar meanings close together, by the free `@cf/qwen/qwen3-embedding-0.6b` model on Cloudflare Workers AI. The text embedded is the answer, its kind and its Wikipedia short description ("Lion, a big cat: Large cat native to Africa and India"). A pair the links rule out still reaches the model when its embeddings are close enough: their cosine, minus the average of each answer's usual cosine to random answers (some answers sit close to everything), at or above 0.09. On 516 pairs scored by hand for relatedness before any similarity was computed (`wiki/calibration/related-*.json`), and on 10,000 random pairs per mode:

| Check | Random pairs that reach the model (easy, hard) | Related pairs (scored 15+) wrongly ruled out |
| --- | --- | --- |
| Links only | 27%, 9% | 20 of 142 |
| Links or meaning 0.09 | 35%, 16% | 10 of 142 |

Meaning catches Goodnight Moon / Moonlight, Lion / Poodle, Cats / Lion and Lego / Dragon, while Hamilton / Pizza stays ruled out. It does not catch factual ties with nothing in common in meaning (Peter Jackson / Troll, Burgundy / Thomas Jefferson). The pairs it lets through that turn out unrelated are mostly two places, which the model then scores low.

Facts from [Wikidata](https://www.wikidata.org/) add a third check and, more usefully, hints for the model. For every answer article, `wiki/9-facts.mjs` fetches its Wikidata item and the values of about 50 properties, grouped by kind: places (country, country of origin, location, birthplace), makers (creator, author, director, performer, manufacturer, developer, founder), topics (genre, movement, field, sport), color, named after, series and franchise, memberships (league, team, party, employer), awards, notable work, and the decade or century it began. A pair gets a hint when one is a fact of the other ("Pizza: country of origin Italy", "Ferrari F40: manufacturer Ferrari", "Mona Lisa: creator Leonardo da Vinci") or when both share a value rare among the answers ("Both in supernatural film" for Spirited Away and My Neighbor Totoro). Rarity is the log of how many answers there are over how many have that value; a shared value must reach 5, so "Both tied to Italy" or "Both from the 1990s" do not count. The model sees the hints with the pair and is told to use them only when they are true and fit.

As a check, facts change little. Links and meaning already let through almost every pair a fact ties together. On 10,000 random pairs per mode, of the pairs links and meaning rule out (about 6,600 easy and 8,600 hard), none has a direct fact and 4 in each mode share a value rare enough (place Netherlands, place Washington, D.C.); no hand-scored pair changes (`wiki/10-calibrate-facts.mjs`). The ten related pairs still ruled out (Peter Jackson / Troll, Burgundy / Thomas Jefferson and others) have no fact in common either.

The data lives in `worker/linkdata/`, which the proxy serves to itself as static files (the `ASSETS` binding): for each article, a compact "fingerprint" of the links it shares with other answer articles, which article each answer maps to, each answer's embedding as 1,024 signed bytes, and its Wikidata facts. It is built from downloads and is not committed, so build it before deploying (below). Answers with no article, or added after the data was built, are always sent to the model. To turn the filter off, set `LINK_FILTER = "0"` in `worker/wrangler.toml` and redeploy.

To rebuild the link data after changing the answer bank (run from the repository root):

```bash
node wiki/1-resolve.mjs
node wiki/2-links.mjs
node --max-old-space-size=8192 wiki/3-calibrate.mjs
node wiki/5-describe.mjs
node wiki/6-embed.mjs
node --max-old-space-size=8192 wiki/7-calibrate-meaning.mjs
node wiki/9-facts.mjs
node --max-old-space-size=8192 wiki/10-calibrate-facts.mjs
node --max-old-space-size=8192 wiki/4-assets.mjs 0.003 0.002 0.09 5
node wiki/8-sounds.mjs
node --max-old-space-size=8192 bank/question-links.mjs
node build.mjs
node worker/test.mjs
```

1. Maps hand-kept answers to articles, skipping answers already mapped (generated answers bring their own). Fix wrong matches in `wiki/overrides.json`; the ones worth checking are listed in `wiki/data/resolve-review.txt`.
2. Downloads each article's links into `wiki/data/links.ndjson`, which is not committed. It saves as it goes, so it can be stopped and rerun. Wikipedia allows 200 requests a minute to clients whose User-Agent gives contact details (the scripts send this repository's URL), and only 10 a minute otherwise, so the whole bank takes a few hours.
3. Shows, for a range of thresholds, how many pairs still reach the model, which known connections would be wrongly ruled out, and the scores ruled-out pairs would get. The reference scores it compares against were written before the link data was looked at.
4. Downloads each article's Wikipedia short description into `wiki/data/descriptions.json` (50 articles a request, a few minutes).
5. Embeds every answer through Wrangler's login (`wiki/embed/wrangler.toml`, no API key) into `wiki/data/embeddings.bin`, about 700 of the 10,000 free daily neurons for the whole bank; reruns embed only new answers. `--compare` tries several ways of writing an answer as text against the hand scores.
6. Shows, for a range of meaning thresholds, how many pairs reach the model and which related pairs are still ruled out.
7. Downloads each article's Wikidata item number and facts into `wiki/data/facts.json` (through the Wikipedia API and the Wikidata query service, 150 items a query, a few minutes).
8. Shows, for a range of fact rarities, how many more pairs facts would send to the model and which.
9. Writes `worker/linkdata/` for the chosen easy, hard and meaning thresholds and fact rarity.
10. Writes the sound-alike and rhyme groups into `src/game.html`. It needs `cmudict.dict` and `LICENSE` from https://github.com/cmusphinx/cmudict in `wiki/data/cmudict/`.
11. Measures how well each pair of questions' answers relate (the share of their common answers' pairs that would reach the model), which hard mode uses to deal games, and writes it into `src/game.html`.

Then build, commit, and redeploy the proxy.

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
