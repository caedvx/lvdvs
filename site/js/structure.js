import { Chess } from '../vendor/chess.js';

// What pawns and lines say about a position. Every function gives squares, from the board alone.

const FILES = 'abcdefgh';
const file = s => FILES.indexOf(s[0]), rank = s => Number(s[1]);
const other = c => (c === 'w' ? 'b' : 'w');
const beside = s => p => Math.abs(file(p) - file(s)) === 1;
// How far a square is ahead of another for a colour. Negative is behind.
const ahead = (c, from, to) => (rank(to) - rank(from)) * (c === 'w' ? 1 : -1);

export const pawns = (fen, c) => new Chess(fen).findPiece({ type: 'p', color: c });
export const isolated = (fen, c) => pawns(fen, c).filter((p, _, all) => !all.some(beside(p)));
export const doubled = (fen, c) => pawns(fen, c).filter((p, _, all) => all.some(q => q !== p && file(q) === file(p)));
export const passed = (fen, c) => pawns(fen, c).filter(p => !pawns(fen, other(c)).some(q => Math.abs(file(q) - file(p)) <= 1 && ahead(c, p, q) > 0));

const lines = (fen, good) => [...FILES].filter((_, i) => good(pawns(fen, 'w').some(p => file(p) === i), pawns(fen, 'b').some(p => file(p) === i))).flatMap(f => [1, 2, 3, 4, 5, 6, 7, 8].map(r => f + r));
export const open = fen => lines(fen, (w, b) => !w && !b);
// No pawn of this colour, but one of the other side to aim at.
export const halfOpen = (fen, c) => lines(fen, (w, b) => (c === 'w' ? !w && b : w && !b));

// Left behind on a line the other side can attack: its neighbours are there, but all further on.
export const backward = (fen, c) => pawns(fen, c).filter((p, _, all) => {
  const near = all.filter(beside(p));
  return near.length && near.every(q => ahead(c, p, q) > 0) && halfOpen(fen, other(c)).includes(p);
});

// Squares in the other half that a pawn of this colour guards and no enemy pawn can ever attack.
export function outposts(fen, c) {
  const mine = pawns(fen, c), theirs = pawns(fen, other(c)), out = [];
  for (const f of FILES) for (const r of c === 'w' ? [5, 6] : [4, 3]) {
    const s = f + r;
    if (!mine.includes(s) && !theirs.includes(s) && mine.some(p => beside(s)(p) && ahead(c, p, s) === 1) && !theirs.some(p => beside(s)(p) && ahead(c, s, p) > 0)) out.push(s);
  }
  return out;
}

// Right in front of the other side's isolated pawn, where no pawn can chase a piece away.
export const front = (fen, c) => isolated(fen, other(c)).map(p => p[0] + (rank(p) + (c === 'w' ? -1 : 1))).filter(s => !new Chess(fen).get(s) || new Chess(fen).get(s).color === c);

const shade = s => (file(s) + rank(s)) % 2;
// The bishop with the most own pawns on its colour, when it is clearly the worse of two.
export function badBishop(fen, c) {
  const list = new Chess(fen).findPiece({ type: 'b', color: c }).map(s => [s, pawns(fen, c).filter(p => shade(p) === shade(s)).length]).sort((a, b) => b[1] - a[1]);
  return list.length === 2 && list[0][1] - list[1][1] >= 2 ? [list[0][0]] : [];
}
// Knights and bishops still on the squares they started on.
export function asleep(fen, c) {
  const chess = new Chess(fen), r = c === 'w' ? 1 : 8;
  return [['b', 'n'], ['g', 'n'], ['c', 'b'], ['f', 'b']].map(([f, t]) => [f + r, t]).filter(([s, t]) => { const p = chess.get(s); return p?.type === t && p.color === c; }).map(([s]) => s);
}

// Squares where a pawn step would attack an enemy pawn and force the position open.
export const breaks = (fen, c) => {
  const chess = new Chess(fen), up = c === 'w' ? 1 : -1, theirs = pawns(fen, other(c)), out = new Set();
  for (const p of pawns(fen, c)) for (let n = 1; n <= (rank(p) === (c === 'w' ? 2 : 7) ? 2 : 1); n++) {
    const s = p[0] + (rank(p) + n * up);
    if (chess.get(s)) break;
    if (theirs.some(q => beside(s)(q) && ahead(c, s, q) === 1)) out.add(s);
  }
  return [...out];
};
const guards = (c, p, q) => beside(p)(q) && ahead(c, p, q) === 1;
// The foot of a pawn chain: it holds another pawn and no pawn holds it.
export const base = (fen, c) => pawns(fen, c).filter((p, _, all) => all.some(q => guards(c, p, q)) && !all.some(q => guards(c, q, p)));
// The pawns on a wing (a to d, or e to h) where this colour has more of them.
export const majority = (fen, c) => [0, 1].flatMap(wing => {
  const on = k => pawns(fen, k).filter(p => file(p) >> 2 === wing);
  return on(c).length > on(other(c)).length ? on(c) : [];
});
// Files at the king, its own and both beside it, where its side has no pawn left.
export const kingFiles = (fen, c) => {
  const k = new Chess(fen).findPiece({ type: 'k', color: c })[0];
  return lines(fen, (w, b) => !(c === 'w' ? w : b)).filter(s => Math.abs(file(s) - file(k)) <= 1);
};

const RULES = { breaks, base, majority, kingFiles, isolated, doubled, passed, backward, open, halfOpen, outposts, front, badBishop, asleep };
// `want` is a rule and a colour, like "isolated w".
export const find = (want, fen) => { const [rule, c] = want.split(' '); return RULES[rule](fen, c); };
export const isLine = want => /^(open|halfOpen|kingFiles)/.test(want);

// Why a clicked square is not the answer.
export function notThis(want, fen, s) {
  const [rule, c] = want.split(' '), name = c === 'b' ? 'Black' : 'White', p = new Chess(fen).get(s);
  const w = pawns(fen, 'w').some(q => q[0] === s[0]), b = pawns(fen, 'b').some(q => q[0] === s[0]);
  if (rule === 'kingFiles') return (c === 'w' ? w : b) ? `${name} still has a pawn on the ${s[0]} file.` : `The ${s[0]} file is not next to the king.`;
  if (rule === 'breaks') return `No ${name.toLowerCase()} pawn can step there and attack a pawn.`;
  if (rule === 'base') return p?.type !== 'p' || p.color !== c ? `Look for a ${name.toLowerCase()} pawn.` : pawns(fen, c).some(q => guards(c, q, s)) ? 'Another pawn holds this one. Go one further down.' : 'This one holds no other pawn.';
  if (rule === 'majority') return p?.type !== 'p' || p.color !== c ? `Look for a ${name.toLowerCase()} pawn.` : 'On this side they have as many pawns, or more.';
  if (isLine(want)) return rule === 'open' ? (w && b ? `Both sides have a pawn on the ${s[0]} file.` : `There is still a pawn on the ${s[0]} file.`)
    : (c === 'w' ? w : b) ? `${name} has a pawn of their own on the ${s[0]} file.` : `The ${s[0]} file has no pawn to aim at. It is fully open.`;
  if (['isolated', 'doubled', 'passed', 'backward'].includes(rule)) {
    if (p?.type !== 'p' || p.color !== c) return `Look for a ${name.toLowerCase()} pawn.`;
    const near = pawns(fen, c).filter(beside(s));
    return { isolated: `This one has a neighbour on ${near[0]}.`, doubled: `It is alone on the ${s[0]} file.`, passed: 'An enemy pawn can still stop it or take it.',
      backward: near.some(q => ahead(c, s, q) <= 0) ? 'A neighbour can still guard this one.' : 'This one is not stuck on a line they can attack.' }[rule];
  }
  if (rule === 'outposts') {
    const foe = pawns(fen, other(c)).find(q => beside(s)(q) && ahead(c, s, q) > 0);
    return foe ? `The pawn on ${foe} could chase a knight away from ${s}.` : pawns(fen, c).some(q => beside(s)(q) && ahead(c, q, s) === 1) ? 'Look deeper in their half.' : `No ${name.toLowerCase()} pawn guards ${s}.`;
  }
  if (rule === 'front') return 'Find the isolated pawn first, then the square it wants to step to.';
  if (rule === 'badBishop') return p?.type === 'b' && p.color === c ? 'Fewer of its own pawns stand on its colour. The other one has it harder.' : `Look for a ${name.toLowerCase()} bishop.`;
  return p?.color === c && 'nb'.includes(p.type) ? 'This one has moved already.' : `Look for a ${name.toLowerCase()} knight or bishop.`;
}
