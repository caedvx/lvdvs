import { Chess } from '../vendor/chess.js';
import { VALUE, toMove } from './coach.js';
import { winChance } from './engine.js';

// `key` marks the moves worth a closer look. The codes are stored with every game, so they never change.
export const GRADES = {
  brilliant: { code: 'B', name: 'Masterstroke', color: '#e6bd5a', key: true },
  great: { code: 'G', name: 'Sharp find', color: '#b59be6', key: true },
  best: { code: 'b', name: 'Top move', color: '#5fb4d9' },
  excellent: { code: 'e', name: 'Strong', color: '#6c9fc0' },
  good: { code: 'g', name: 'Solid', color: '#7d93a6' },
  book: { code: 'k', name: 'Opening', color: '#8c8a86' },
  forced: { code: 'f', name: 'Only move', color: '#8a8a90' },
  inaccuracy: { code: 'i', name: 'Loose', color: '#b3ac5c' },
  mistake: { code: 'm', name: 'Mistake', color: '#e0814a', key: true },
  miss: { code: 'x', name: 'Missed chance', color: '#d183ad', key: true },
  blunder: { code: 'X', name: 'Blunder', color: '#d4405c', key: true },
};
const BY_CODE = Object.fromEntries(Object.entries(GRADES).map(([k, g]) => [g.code, k]));
export const pack = list => list.map(k => GRADES[k].code).join('');
export const unpack = (text, count) => (typeof text === 'string' && text.length === count && [...text].every(c => BY_CODE[c]) ? [...text].map(c => BY_CODE[c]) : null);

export function bookKey(fen) {
  let h = 5381;
  for (const c of fen.split(' ').slice(0, 3).join(' ')) h = ((h * 33) ^ c.charCodeAt(0)) >>> 0;
  return h.toString(36);
}

// How many moves from the start are known opening moves, and the name of the opening.
export function readOpening(pos, book) {
  let count = 0, name = null;
  if (book) {
    while (count + 1 < pos.length) {
      const hit = book.book[bookKey(pos[count + 1].fen)];
      if (hit === undefined) break;
      if (hit >= 0) name = book.names[hit];
      count++;
    }
  }
  return { count, name };
}

// The moved piece can be taken for less than it is worth.
function isSacrifice(move) {
  const chess = new Chess(move.after);
  const paid = VALUE[move.piece] - (move.captured ? VALUE[move.captured] : 0);
  if (move.piece === 'k' || move.promotion || paid < 2) return false;
  const takers = chess.moves({ verbose: true }).filter(m => m.to === move.to && m.captured);
  if (!takers.length) return false;
  return !chess.attackers(move.to, move.color).length || takers.some(m => VALUE[m.piece] + 1 < paid && m.piece !== 'k');
}

// Bands are win chance lost, in points: 2, 5, 10 and 20.
// `before` and `after` are seen by the side to move. `second` is the next best move's score for the mover,
// `gift` the points the opponent's last move gave away, `slip` a big mistake by the drill rules, `thrown` the material it drops: a lost queen is a blunder in any position.
export function gradeMove({ fen, uci, before, after, second = null, last = null, gift = 0, slip = false, thrown = 0 }) {
  const chess = new Chess(fen);
  const choices = chess.moves().length;
  if (choices === 1) return 'forced';
  const move = chess.move(toMove(uci));
  if (chess.isCheckmate()) return 'best';
  const had = winChance(before.cp), has = winChance(-after.cp);
  if (uci === before.pv?.[0]) {
    if (second === null) return 'best';
    const other = winChance(second);
    if (isSacrifice(move) && has >= 50 && other < 95) return 'brilliant';
    const plain = move.captured && (last?.slice(2, 4) === move.to || VALUE[move.captured] > VALUE[move.piece] || !new Chess(move.after).attackers(move.to, move.color === 'w' ? 'b' : 'w').length);
    if (!plain && choices > 3 && had - other >= 15 && had >= 40) return 'great';
    return 'best';
  }
  const lost = Math.max(0, had - has);
  if (lost < 10 && !slip) return lost < 2 ? 'excellent' : lost < 5 ? 'good' : 'inaccuracy';
  const best = new Chess(fen).move(toMove(before.pv[0]));
  if (before.mate > 0 && has >= 70) return 'miss';
  if (gift >= 10 && best.captured && has >= Math.max(40, had - gift - 5)) return 'miss';
  return lost >= 20 || thrown >= 5 ? 'blunder' : 'mistake';
}

// Up is good, down is bad, twice is more of it.
const line = d => `<path fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="square" d="${d}"/>`;
const solid = d => `<path fill="currentColor" d="${d}"/>`;
const DRAWN = {
  brilliant: solid('M12 3.6l1.9 6.5 6.5 1.9-6.5 1.9L12 20.4l-1.9-6.5L3.6 12l6.5-1.9z'),
  great: solid('M12 4.6l5.6 6.8H6.4zM12 12.2l5.6 6.8H6.4z'),
  best: solid('M12 6.4l6.4 9.6H5.6z'),
  excellent: line('M12 7.5v9M7.5 12h9'),
  good: line('M7.5 12h9'),
  book: line('M7.5 9.3h9M7.5 14.7h9'),
  forced: solid('M9 9h6v6H9z'),
  inaccuracy: line('M8 8l8 8'),
  mistake: solid('M12 17.6L5.6 8h12.8z'),
  miss: '<rect x="7.8" y="7.8" width="8.4" height="8.4" fill="none" stroke="currentColor" stroke-width="2.4"/>',
  blunder: solid('M12 11.8L6.4 5h11.2zM12 19.4l-5.6-6.8h11.2z'),
};

export const gradeIcon = k => `<svg class="grade" viewBox="0 0 24 24" aria-hidden="true" color="${k === 'blunder' ? '#fff' : '#111113'}"><rect x="1" y="1" width="22" height="22" rx="5" fill="${GRADES[k].color}"/>${DRAWN[k]}</svg>`;
