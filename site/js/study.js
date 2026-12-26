import { Chess } from '../vendor/chess.js';
import { winChance } from './engine.js';
import { explainMistake, swing, toUci } from './coach.js';

export const BIG = 15;

export async function evaluate(engine, fen, opts) {
  const chess = new Chess(fen);
  if (chess.isCheckmate()) return { cp: -10000, mate: 0, pv: [], lines: [] };
  if (chess.isDraw()) return { cp: 0, mate: null, pv: [], lines: [] };
  return engine.search(fen, opts);
}

// Win chance lost by the side that moved, 0 to 100.
export const loss = (before, after) => Math.max(0, winChance(before.cp) - winChance(-after.cp));

// A big drop in win chance, or a piece thrown away while far ahead.
export function isBigMistake(uci, before, after, afterFen) {
  if (uci === before.pv?.[0]) return false;
  if (loss(before, after) >= BIG) return true;
  if (before.cp < -300) return false;
  if (after.mate > 0 && after.mate <= 4) return true;
  const drop = Math.min(before.cp, 2000) - Math.min(-after.cp, 2000);
  return drop >= 300 && after.pv?.length > 0 && swing(afterFen, after.pv).first >= 3;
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

export async function analyseGame(engine, game, { movetime = 120, recheck = 500, onProgress = () => {}, stopped = () => false } = {}) {
  const pos = positions(game);
  const evals = [];
  for (let i = 0; i < pos.length; i++) {
    if (stopped()) return null;
    evals.push(await evaluate(engine, pos[i].fen, { movetime }));
    onProgress((i + 1) / pos.length);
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
  return { ...game, chance, drills };
}
