# LVDVS

A chess trainer that runs entirely in your browser. Play a human-like opponent, drill your own mistakes, and review games.

- **Play:** Maia-3 plays the moves people of the chosen rating play (600 to 2000). Big mistakes are held before they count, and hints come in steps.
- **Drills:** positions from your own games. Failed ones return sooner.
- **Review:** up to three moments that decided the game, with a win-chance graph.
- **Extension:** opens chess.com's Game Review here, with the same game loaded.

## Run

```sh
./lvdvs        # http://127.0.0.1:8471
npm test
```

`site/` is static and can be hosted as it is. Cloudflare Pages: output directory `site`, no build step.

## Open a game by link

```
/review#pgn=<URL-encoded PGN>&side=w|b
```

`side` is optional. The game stays after the `#`, so it is never sent to a server.

## Extension

```sh
cd extension
npx web-ext lint -s .
```

To try it: `about:debugging#/runtime/this-firefox`, Load Temporary Add-on, `extension/manifest.json`. It talks to `www.chess.com`, `api.chess.com` and the LVDVS address in its popup, and only after you ask for a review of a finished game.

Signing needs an addons.mozilla.org API key in `WEB_EXT_API_KEY` and `WEB_EXT_API_SECRET`:

```sh
npx web-ext sign -s extension --channel unlisted
```

## Licence

AGPL-3.0-or-later. Bundled parts keep their own: Stockfish (GPL-3), Maia-3 (GPL-3), Cburnett chess pieces by Colin M.L. Burnett (GPL-2 or later), chess.js (BSD-2), ONNX Runtime Web (MIT), Geist (OFL).

Stockfish source: https://github.com/nmrugg/stockfish.js. Maia-3 source: https://github.com/CSSLab/maia-platform-frontend.
