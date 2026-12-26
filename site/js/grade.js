import { Chess } from '../vendor/chess.js';
import { VALUE, toMove } from './coach.js';
import { winChance } from './engine.js';

// Names, order and colours follow chess.com. `key` marks the moves worth a closer look.
export const GRADES = {
  brilliant: { code: 'B', name: 'Brilliant', color: '#26c2a3', key: true },
  great: { code: 'G', name: 'Great', color: '#749bbf', key: true },
  best: { code: 'b', name: 'Best', color: '#81b64c' },
  excellent: { code: 'e', name: 'Excellent', color: '#81b64c' },
  good: { code: 'g', name: 'Good', color: '#95b776' },
  book: { code: 'k', name: 'Book', color: '#d5a47d' },
  forced: { code: 'f', name: 'Forced', color: '#97af8b' },
  inaccuracy: { code: 'i', name: 'Inaccuracy', color: '#f7c631' },
  mistake: { code: 'm', name: 'Mistake', color: '#ffa459', key: true },
  miss: { code: 'x', name: 'Miss', color: '#ff7769', key: true },
  blunder: { code: 'X', name: 'Blunder', color: '#fa412d', key: true },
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

// Bands are win chance lost, in points: 2, 5, 10 and 20, as chess.com publishes them.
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

const star = 'M12 5.2l2.1 4.4 4.8.6-3.5 3.3.9 4.8L12 15.9l-4.3 2.4.9-4.8-3.5-3.3 4.8-.6z';
const DRAWN = {
  best: `<path fill="#fff" d="${star}"/>`,
  excellent: '<path fill="#fff" d="M6 11h2.4v7H6zM9.6 11l2.7-5.6c1.5 0 2.1 1.1 1.8 2.4L13.7 10h3.5c1 0 1.6.9 1.4 1.8l-1.1 4.8c-.2.9-.9 1.4-1.8 1.4H9.6z"/>',
  good: '<path fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" d="M7 12.6l3.4 3.4L17 8.8"/>',
  book: '<path fill="#fff" d="M5.2 7.4c2.3-.7 4.4-.5 6.2.7v9.2c-1.8-1-3.9-1.2-6.2-.6zM18.8 7.4c-2.3-.7-4.4-.5-6.2.7v9.2c1.8-1 3.9-1.2 6.2-.6z"/>',
  forced: '<path fill="#fff" d="M6 10.2h6V6.8l6.2 5.2L12 17.2v-3.4H6z"/>',
  miss: '<path fill="none" stroke="#fff" stroke-width="2.8" stroke-linecap="round" d="M8 8l8 8M16 8l-8 8"/>',
};
const TYPED = { brilliant: '!!', great: '!', inaccuracy: '?!', mistake: '?', blunder: '??' };

export const gradeIcon = k => `<svg class="grade" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="${GRADES[k].color}"/>${DRAWN[k] ?? `<text x="12" y="17.2" text-anchor="middle" fill="#fff" font-size="14.5" font-weight="800">${TYPED[k]}</text>`}</svg>`;
