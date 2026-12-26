import { Chess } from '../vendor/chess.js';
import { readGame, splitPgn } from './study.js';

const MAX_CHARS = 200000;
const MAX_PLIES = 1000;

// Reads "#pgn=<encoded PGN>&side=w|b". The PGN can come from anywhere, so
// nothing in it is trusted. Returns null, { error } or { game }.
export function readLink(hash, player = '') {
  if (!/^#(?:.*&)?pgn=/.test(hash)) return null;
  if (hash.length > MAX_CHARS * 3) return { error: 'The game in this link is too long.' };
  const params = new URLSearchParams(hash.slice(1));
  return readPgn(params.get('pgn'), { side: params.get('side'), player });
}

export function readPgn(text, { side = null, player = '' } = {}) {
  const pgn = String(text ?? '').trim();
  if (!pgn) return { error: 'The link has no game in it.' };
  if (pgn.length > MAX_CHARS) return { error: 'The game in this link is too long.' };
  if (splitPgn(pgn).length > 1) return { error: 'The link holds more than one game. Import the file instead.' };
  const variant = pgn.match(/\[Variant\s+"([^"]*)"\]/i)?.[1];
  if (variant && !/^(standard|chess|from position)$/i.test(variant)) return { error: 'Only standard chess can be reviewed here.' };
  let game;
  try {
    game = readGame(pgn, player);
  } catch (e) {
    const move = String(e.message).match(/Invalid move in PGN: (\S{1,12})/)?.[1];
    return { error: move ? `The game stops making sense at the move ${move}.` : 'This is not a readable chess game.' };
  }
  if (!game.moves.length) return { error: 'The game has no moves.' };
  if (game.moves.length > MAX_PLIES) return { error: 'The game in this link is too long.' };
  if (new Chess(game.start).isGameOver()) return { error: 'The starting position is already finished.' };
  game.me = side === 'w' || side === 'b' ? side : game.me ?? 'w';
  return { game };
}
