# LVDVS design

Chess trainer for a beginner that runs in the browser. Approved 2026-12-26.

**Why:** beginners lose most games by hanging pieces and skipping free captures. The app trains one habit: before each move, check what is free and what is hanging.

**Goals**
- Play: a realistic opponent, not one that blunders on purpose. Maia-3 (neural net trained on human games) predicts what a player of the chosen rating would play, chosen in chess.com rapid ratings, 400 to 1600 (`maiaRating` in `js/maia.js`; how it was fitted is in the README). A big mistake is held before it counts; the coach asks about the danger, and the player tries again or plays it anyway. Hints come in three steps: question, piece, move with reason. Takebacks.
- Drills: positions from the player's own mistakes. Failed ones return sooner. New games add more, played here or fetched from chess.com by name.
- Review: at most three moments per game, plus a win-chance graph.

**Not goals:** accounts, opening theory, a chat model that decides what is a mistake (it can invent wrong chess). Verdicts, hints and lessons come from engine lines and board rules; the optional coach text only rewords facts.

**Approaches:** local web app with Stockfish in a worker (picked: quick, works offline); desktop app (slower to build, no gain); chat-model coach (unreliable analysis).

**Parts**
- `js/engine.js` UCI queue; `js/coach.js` hints and explanations; `js/maia.js` and `js/maia-worker.js` the opponent; `js/study.js` game analysis; `js/store.js` progress and drill schedule. All run in Node too, so they are tested there.
- `js/lesson.js` explains a mistake: the cause (left a guard, landed on a covered square, opened a line, ignored a threat), both lines move by move, and one rule. Only board facts and engine lines. `js/walk.js` steps through those lines on the board.
- `js/tutor.js` optional coach text per move from OpenRouter: cheap paid models first, free ones when the key has no credit. Models were picked by blind grading on 16 positions from four games (2026-12-26): GLM 5.3 Flash scored within noise of models costing three times more. Facts in, prose out: `factsFor` builds the facts, `verify` drops sentences the position contradicts. Stored in `notes` by game id; only missing moves are asked for again.
- `js/grade.js` names each move (own names, colours and symbols) and reads the opening book `data/openings.json`, built by `tools/build-openings.mjs` from the CC0 lichess-org/chess-openings list. `js/habits.js` groups big mistakes by cause across games, plus "never castled in 12 moves", and ranks them by win chance lost in the last 20 games.
- Live feedback: `play.grade` grades each move from evaluations the game already needs; `explainMove` asks a paid model about slips and best finds only.
- `js/talk.js` is the free coach: `greet` sums up a game, `say` comments on one move. Every line rests on a grade, a win chance, an engine line or the board. Language model text replaces it where there is some.
- `js/costs.js` adds up what OpenRouter reports as the cost of each answer, one entry per run, united over synced devices.
- `js/sync.js` and `js/sync-panel.js`: one encrypted document per code on sync.caedvx.com, the same protocol as Palaestra (own path and salt). `combine` gives the same result in either order, so devices settle. Games and drills are united; progress takes the copy seen most; settings follow the latest change; a device that joins takes the settings it finds. The key stays out. Syncs on open, 4 s after a change, when the tab hides or returns, and by hand.
- `js/setup.js` checks and builds custom start positions. Games from them never change the rating.
- `js/rating.js` works out the player's level from stored games, so it needs no storage or sync of its own; `js/level.js` shows it. Only rated games against Maia count, because most practice games have a held move.
- `js/learn.js` is a lesson without the screen: show, try, own mistakes, and missed positions again at the end. A lesson is done when every position was solved without the answer. The first wrong try goes to Drills. Results live in `store.learn` and sync. The win bar is hidden in Learn.
- `js/structure.js` finds weak pawns, passed pawns, outposts, open files and bad bishops from the board alone, and says why a clicked square is not one. Lessons about structure ask for a square (`spot`) or a plan (`plan`); the answer to a `spot` is always computed, never written down. Units for members are kept out of this repository and load only in the local app until there is a server that checks who asks.
- `js/look.js` board looks. `js/board.js`, `js/app.js` interface.
- `tools/build-seed.mjs` turns a PGN file into `private/seed.json`, which only the local server serves.
- `js/intake.js` opens `/review#pgn=...&side=w|b`. The PGN is untrusted: size, move and variant checks, and every value is escaped.
- `extension/` adds its own button beside chess.com's Game Review; taking over theirs is a switch, off by default. Bot games have no address to look up, so a finished one is read from the board on the page (`boardGame`). Order: `/callback/<live|daily>/game/<id>` (undocumented), then the public monthly archive, then chess.com's own review. Moves use a two-character code per move; some daily games store castling as king takes rook.
- No file may be named like a tracker (`analyse.js` was blocked by EasyPrivacy).

**System sheet**
Radius: control 8, card 14. Controls 32 and 36. Type: Geist, 12 / 13-14 / 15 / 18-20; Caedvx Display for the name, panel titles and the rating. Ground: black, panel #111113 to #0b0b0c with a lit 1 px rim, same as the other CAEDVX trainers. Primary button: graphite.

Looks (CSS tokens on `data-look`): Caedvx = graphite and off-white; Imperial = crimson, black and gold, same pieces; Classic = the crimson board with round pieces. The pieces follow the Caedvx Display letters: stacked bars like the E, the slope of the A, flat cuts, and the north star of the mark on the king.

Colour jobs: danger, good and look each have one arrow and mark colour per look; king in check is red. Motion: pieces 200 ms, a played line about one move a second.
