# LVDVS design

Chess trainer for a beginner that runs in the browser. Approved 2026-12-26.

**Why:** beginners lose most games by hanging pieces and skipping free captures. The app trains one habit: before each move, check what is free and what is hanging.

**Goals**
- Play: a realistic opponent, not one that blunders on purpose. Maia-3 (neural net trained on human games) predicts what a player of the chosen rating would play, 600 to 2000. 600 is the default. A big mistake is held before it counts; the coach asks about the danger, and the player tries again or plays it anyway. Hints come in three steps: question, piece, move with reason. Takebacks.
- Drills: positions from the player's own mistakes. Failed ones return sooner. New games and imported PGNs add more.
- Review: at most three moments per game, plus a win-chance graph.

**Not goals:** accounts, opening theory, a chat-model coach (it can invent wrong chess). Every hint comes from engine lines and board rules.

**Approaches:** local web app with Stockfish in a worker (picked: quick, works offline); desktop app (slower to build, no gain); chat-model coach (unreliable analysis).

**Parts**
- `js/engine.js` UCI queue; `js/coach.js` hints and explanations; `js/maia.js` and `js/maia-worker.js` the opponent; `js/study.js` game analysis; `js/store.js` progress and drill schedule. All run in Node too, so they are tested there.
- `js/board.js`, `js/app.js` interface.
- `tools/build-seed.mjs` turns a PGN file into `private/seed.json`, which only the local server serves.
- `js/intake.js` opens `/review#pgn=...&side=w|b`. The PGN is untrusted: size, move and variant checks, and every value is escaped.
- `extension/` sends chess.com's Game Review here. Order: `/callback/<live|daily>/game/<id>` (undocumented), then the public monthly archive, then chess.com's own review. Moves use a two-character code per move; some daily games store castling as king takes rook.
- No file may be named like a tracker (`analyse.js` was blocked by EasyPrivacy).

**System sheet**
Radius: control 8, card 14, tag 4, track 11. Controls 32 and 36. Type: Geist or system sans, 12 / 13-14 / 15 / 20; wordmark only in Caedvx Display. Ground: near-neutral dark, four steps. Colour: amber = danger to you, green = a good move, blue-grey = selection and hints, muted red = king in check. Primary button: graphite. Lit rim on the panel; the board is the one physical object, with a slab edge. Motion: pieces 180 ms, panels 160 ms.
