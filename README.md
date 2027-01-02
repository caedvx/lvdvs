# LVDVS

Live at [lvdvs.caedvx.com](https://lvdvs.caedvx.com).

A chess trainer that runs entirely in your browser. Not affiliated with Chess.com or Lichess. Play a human-like opponent, drill your own mistakes, and review games.

- **Play:** Maia-3 plays like people with the chosen chess.com rapid rating (400 to 1600), mistakes included. Big mistakes are held before they count, and hints come in steps.
- **Learn:** short lessons. The coach shows an idea, you try it, then you meet it in your own games' mistakes, and you can play it out against the bot. Positions you miss come again. Unit 1, free and hanging pieces, is open to all. More units, on strategy, are for members and not in this repository.
- **Live feedback:** each move is graded as you play. With your own OpenRouter key the coach also comments on slips and best finds, about $0.001 a game.
- **Drills:** positions from your own games. Failed ones return sooner.
- **Review:** one key move at a time, with a win-chance graph. Every mistake is explained, and what you should have played and what your move allows can be shown on the board.
- **Sync (optional):** one code keeps games, drills, coach text and settings the same on all your devices. Encrypted in the browser before it is sent; the server cannot read it. Your OpenRouter key is never synced.
- **Any position:** play on from a review or a drill, set up a board by hand, or paste a FEN.
- **Every move graded:** from masterstroke to blunder, on the board, in the move list and in a report. Grades follow the win chance a move loses; a lost queen or rook counts as a blunder even in a decided game.
- **Your level:** an estimated rating with an honest range, on chess.com, Lichess, US Chess and FIDE scales.
- **Habits:** the coach finds the mistake you repeat most, asks about it before your moves, names it when it happens again and collects its drills.
- **A coach that talks through every game:** how the game went, where it turned, and a comment on each move of both sides. Built from grades, engine lines and the board; no language model, no key, free.
- **Key moves click-through:** Previous and Next (or P and N) go from one of your key moves to the next and skip the rest. Each slip among them shows the move you should have played and why.
- **Moves explained by a language model (optional):** your key moves or every move; with an OpenRouter key, a language model writes a short coach text for each move. With credit on the key a game costs about $0.002; without credit it uses free models, which are slower and often busy. They get only facts from the engine and the board, and sentences naming a move, piece or square that is not there are dropped. The text can still be wrong. Moves and positions go to OpenRouter; player names do not. Each review shows what it cost, and "AI key and costs" adds up today, this week, this month and all time. Your key is kept in your browser and sent only to OpenRouter. Without a key, the hosted site can give each visitor a few free reviews a month; those pass through `functions/api/coach.js`, which counts them by a keyed hash of the IP address that is deleted after the month.
- **Extension:** adds an "Review in LVDVS" button beside chess.com's Game Review, which opens the same game here, games against bots included. chess.com's button keeps working; a switch in the popup makes it open LVDVS too.

## Run

```sh
./lvdvs        # http://127.0.0.1:8471
npm test
```

`site/` is static and can be hosted as it is. Cloudflare Pages: output directory `site`, no build step.

Free AI reviews are off unless the Pages project has a D1 database bound as `DB` (`functions/schema.sql`) and a secret `OPENROUTER_KEY`. Limits: 3 a month for each visitor, 50 a day in total.

Coached games, where the coach talks with you while you play the bot, are in testing. On the hosted site they need a member code with its own monthly budget (`functions/api/live.js`, made with `./invite`); a copy you run yourself has them once you add a key.

## How strong is the opponent?

Maia-3 counts in Lichess ratings, which run higher than chess.com's. The scale was fitted to 420 public 10-minute games, 60 for each chess.com rating from 400 to 1600, 200 positions each. Two things were compared at every Maia setting: how well it predicts the move the player made, and how much win chance it gives away per move.

| chess.com | Players lose per move | Maia setting, by moves | Maia setting, by loss | Used |
|---|---|---|---|---|
| 400 | 8.4 ± 1.3 | 880 | 750 | 645 |
| 600 | 8.4 ± 1.2 | 930 | 600 | 855 |
| 800 | 6.2 ± 0.7 | 960 | 880 | 1065 |
| 1000 | 6.2 ± 0.9 | 1210 | 1110 | 1275 |
| 1200 | 3.9 ± 0.5 | 1560 | 1670 | 1485 |
| 1400 | 3.6 ± 0.5 | 1520 | 2000 | 1695 |
| 1600 | 4.3 ± 0.6 | 1800 | 1960 | 1905 |

The line used is 1.05 × rating + 225. Expect it to be right within a couple of hundred points, not exact.

## How good is the level?

LVDVS works out your level from results, with Glicko-1 on the chess.com rapid scale. Rated games against Maia count, and so do games with a clock against people on chess.com. If your chess.com name is known, your public rating there replaces everything older. Practice games, bot games and daily games do not count.

Tested on 19 public players from four countries by hiding their rating and using only results (`node tools/check-rating.mjs`, 2 January 2027):

| Games | Typical error | Real rating inside the range shown |
|---|---|---|
| 5 | 154 | 74% |
| 10 | 83 | 79% |
| 20 | 49 | 89% |
| 40 | 31 | 95% |

chess.com pairs players of similar strength, which helps the estimate. Games against Maia were not part of the test.

Other scales come from the [ChessGoals comparison](https://chessgoals.com/rating-comparison/) of July 2026, which starts at 815 chess.com rapid. Below that the line is extended and marked as rough. No FIDE number is shown under 1340.

## Open a game by link

```
/review#pgn=<URL-encoded PGN>&side=w|b
```

`side` is optional. The game stays after the `#`, so it is never sent to a server.

## Pieces

The Caedvx and Imperial sets are generated: `python tools/build-pieces.py site/looks` (needs shapely).

## Extension

```sh
cd extension
npx web-ext lint --self-hosted -s .
```

Install it with the button on [lvdvs.caedvx.com](https://lvdvs.caedvx.com). Firefox and Zen then update it by themselves from `site/extension/updates.json`. Chrome, Brave, Edge and other Chromium browsers load it unpacked from a zip, and the site says when there is a new version.

To try changes: `about:debugging#/runtime/this-firefox`, Load Temporary Add-on, `extension/manifest.json`. It talks to `www.chess.com`, `api.chess.com` and the LVDVS address in its popup, and only after you ask for a review of a finished game. On lvdvs.caedvx.com it only tells the page its version.

A release needs an addons.mozilla.org API key in `WEB_EXT_API_KEY` and `WEB_EXT_API_SECRET`:

```sh
npx web-ext sign -s extension --channel unlisted
node tools/build-extension.mjs web-ext-artifacts/<signed>.xpi
```

## Lessons

`site/data/unit-1.json` holds the lessons. Positions come from the [Lichess puzzle database](https://database.lichess.org/#puzzles) (CC0), picked with `tools/find-positions.mjs`. `npm test` checks that what the coach says about a board is true; `node tools/check-lessons.mjs` has Stockfish look at every position again and takes about 30 seconds.

## Licence

AGPL-3.0-or-later. Bundled parts keep their own: Stockfish (GPL-3), Maia-3 (GPL-3), the Classic pieces, recoloured from RhosGFX (CC0), chess.js (BSD-2), ONNX Runtime Web (MIT), Geist (OFL).

Stockfish source: https://github.com/nmrugg/stockfish.js. Maia-3 comes from https://github.com/CSSLab/maia-platform-frontend (GPL-3); its research code at https://github.com/CSSLab/maia3 is AGPL-3.
