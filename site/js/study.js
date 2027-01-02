import { Chess } from '../vendor/chess.js';
import { winChance } from './engine.js';
import { explainMistake, swing, toUci } from './coach.js';
import { gradeMove, pack, readOpening } from './grade.js';

export const BIG = 15;

export async function evaluate(engine, fen, opts) {
  const chess = new Chess(fen);
  if (chess.isCheckmate()) return { cp: -10000, mate: 0, pv: [], lines: [] };
  if (chess.isDraw()) return { cp: 0, mate: null, pv: [], lines: [] };
  return engine.search(fen, opts);
}

// Win chance lost by the side that moved, 0 to 100.
export const loss = (before, after) => Math.max(0, winChance(before.cp) - winChance(-after.cp));

// Material the opponent wins at once after a move, when it also costs that much in the engine's eyes.
export function thrown(uci, before, after, afterFen) {
  if (uci === before.pv?.[0] || before.cp < -1200 || !after.pv?.length) return 0;
  const drop = Math.min(before.cp, 2000) - Math.min(-after.cp, 2000);
  if (drop < 150) return 0;
  // Scores bunch up in won positions, so a lost rook or queen counts at a smaller drop.
  const lost = Math.max(0, swing(afterFen, after.pv).first);
  return drop >= 300 || lost >= 5 ? lost : 0;
}

// A big drop in win chance, or a piece thrown away while the game is already far one way.
export function isBigMistake(uci, before, after, afterFen) {
  if (uci === before.pv?.[0]) return false;
  if (loss(before, after) >= BIG) return true;
  if (before.cp >= -300 && after.mate > 0 && after.mate <= 4) return true;
  return thrown(uci, before, after, afterFen) >= 3;
}

export function makeDrill(fen, uci, before, after, meta = {}) {
  const why = explainMistake(fen, uci, before, after);
  return { id: fen, fen, played: uci, playedSan: why.played, theme: why.theme, loss: Math.round(loss(before, after)),
    before: { cp: before.cp, mate: before.mate ?? null, pv: before.pv.slice(0, 7) },
    after: { cp: after.cp, mate: after.mate ?? null, pv: (after.pv ?? []).slice(0, 7) }, ...meta };
}

function hash(text) {
  let h = 5381;
  for (const c of text) h = ((h * 33) ^ c.charCodeAt(0)) >>> 0;
  return h.toString(36);
}

export const splitPgn = text => text.replace(/^\uFEFF|\r/g, '').split(/\n(?=\[Event )/).filter(s => s.trim());

const tidy = (s, max = 60) => String(s ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '').slice(0, max);
const rating = s => (/^\d{1,4}$/.test(s ?? '') ? Number(s) : null);

// Seconds left after each move, or null unless every move has a clock.
function readClocks(pgn, count) {
  const found = [...pgn.matchAll(/\[%clk\s+(\d+):(\d{1,2}):(\d{1,2}(?:\.\d+)?)\]/g)].map(m => m[1] * 3600 + m[2] * 60 + Number(m[3]));
  return count && found.length === count ? found : null;
}

// Seconds the player spent on the move at `ply`.
export function spent(game, ply) {
  const m = /^(\d+)(?:\+(\d+(?:\.\d+)?))?$/.exec(game.timeControl ?? '');
  if (!game.clocks || !m) return null;
  return Math.max(0, (game.clocks[ply - 2] ?? Number(m[1])) + Number(m[2] ?? 0) - game.clocks[ply]);
}

export function paceText(tc) {
  let m = /^(\d+)(?:\+(\d+(?:\.\d+)?))?$/.exec(tc ?? '');
  if (m) return `${m[1] % 60 ? `${m[1]} s` : `${m[1] / 60} min`}${Number(m[2]) ? ` + ${Number(m[2])} s` : ''}`;
  m = /^1\/(\d+)$/.exec(tc ?? '');
  return m ? `${Math.round(m[1] / 86400)} days a move` : '';
}

export function readGame(pgn, player = '') {
  const chess = new Chess();
  chess.loadPgn(pgn);
  const h = chess.getHeaders();
  const moves = chess.history({ verbose: true });
  const same = name => !!player.trim() && name?.toLowerCase() === player.trim().toLowerCase();
  const me = same(h.White) ? 'w' : same(h.Black) ? 'b' : null;
  return { id: `${h.Date} ${h.White} ${h.Black} ${moves.length} ${hash(moves.map(toUci).join(''))}`,
    white: tidy(h.White) || 'White', black: tidy(h.Black) || 'Black', date: tidy(h.Date, 10).replaceAll('.', '-'), result: tidy(h.Result, 7), me,
    whiteElo: rating(h.WhiteElo), blackElo: rating(h.BlackElo), timeControl: tidy(h.TimeControl, 20), clocks: readClocks(pgn, moves.length),
    site: /lichess\.org/i.test(`${h.Site} ${h.Link}`) ? 'lichess' : /chess\.com/i.test(`${h.Site} ${h.Link}`) ? 'chess.com' : null,
    start: moves[0]?.before ?? chess.fen(), moves: moves.map(toUci) };
}

export function positions(game) {
  const chess = new Chess(game.start);
  const out = [{ fen: chess.fen(), san: null }];
  for (const uci of game.moves) {
    const m = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    out.push({ fen: m.after, san: m.san, from: m.from, to: m.to });
  }
  return out;
}

// Names every move the way chess.com does. A best move gets a second look: how good was the next best one?
async function gradeAll(engine, game, pos, evals, { book, stopped, onProgress }) {
  const opening = readOpening(pos, book);
  const grades = [];
  for (let i = 0; i < game.moves.length; i++) {
    if (stopped()) return null;
    if (i < opening.count) { grades.push('book'); continue; }
    const [before, after, uci] = [evals[i], evals[i + 1], game.moves[i]];
    let second = null;
    if (uci === before.pv?.[0] && Math.abs(before.cp) < 3000) second = (await engine.search(pos[i].fen, { movetime: 120, multipv: 2 })).lines[1]?.cp ?? null;
    grades.push(gradeMove({ fen: pos[i].fen, uci, before, after, second, last: game.moves[i - 1] ?? null,
      gift: i ? loss(evals[i - 1], before) : 0, slip: isBigMistake(uci, before, after, pos[i + 1].fen), thrown: thrown(uci, before, after, pos[i + 1].fen) }));
    onProgress((i + 1) / game.moves.length);
  }
  return { grades: pack(grades), opening: opening.name };
}

// Grades for a game that was analysed before grades existed. Its drills stay as they are.
export async function gradeGame(engine, game, { movetime = 80, book = null, stopped = () => false, onProgress = () => {} } = {}) {
  const pos = positions(game), evals = [];
  for (let i = 0; i < pos.length; i++) {
    if (stopped()) return null;
    evals.push(await evaluate(engine, pos[i].fen, { movetime }));
    onProgress(((i + 1) / pos.length) * 0.7);
  }
  for (const d of game.drills) { evals[d.ply] = d.before; evals[d.ply + 1] = d.after; }
  return gradeAll(engine, game, pos, evals, { book, stopped, onProgress: p => onProgress(0.7 + p * 0.3) });
}

export async function analyseGame(engine, game, { movetime = 120, recheck = 500, book = null, onProgress = () => {}, stopped = () => false } = {}) {
  const pos = positions(game);
  const evals = [];
  for (let i = 0; i < pos.length; i++) {
    if (stopped()) return null;
    evals.push(await evaluate(engine, pos[i].fen, { movetime }));
    onProgress(((i + 1) / pos.length) * 0.8);
  }
  const drills = [];
  for (let i = 0; i < game.moves.length; i++) {
    const mover = pos[i].fen.split(' ')[1];
    if (mover !== game.me || !isBigMistake(game.moves[i], evals[i], evals[i + 1], pos[i + 1].fen)) continue;
    if (stopped()) return null;
    const before = await evaluate(engine, pos[i].fen, { movetime: recheck });
    const after = await evaluate(engine, pos[i + 1].fen, { movetime: recheck });
    if (!isBigMistake(game.moves[i], before, after, pos[i + 1].fen)) continue;
    evals[i] = before;
    evals[i + 1] = after;
    drills.push(makeDrill(pos[i].fen, game.moves[i], before, after, {
      ply: i, last: i ? game.moves[i - 1] : null, against: game.me === 'w' ? game.black : game.white, date: game.date }));
  }
  const chance = evals.map((e, i) => Math.round(winChance(pos[i].fen.split(' ')[1] === 'w' ? e.cp : -e.cp)));
  const graded = await gradeAll(engine, game, pos, evals, { book, stopped, onProgress: p => onProgress(0.8 + p * 0.2) });
  return graded && { ...game, chance, drills, ...graded };
}
