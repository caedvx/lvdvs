// Finds teaching positions for unit 1 in Lichess puzzle rows (CC0) and has Stockfish judge them.
// Usage: node tools/find-positions.mjs puzzles.csv > found.json
import { readFileSync } from 'node:fs';
import { Chess } from '../site/vendor/chess.js';
import { VALUE, hintFor, loose, toMove, toUci } from '../site/js/coach.js';
import { evaluate, isBigMistake, loss } from '../site/js/study.js';
import { nodeEngine } from './engine-node.mjs';

const other = c => (c === 'w' ? 'b' : 'w');
const count = fen => fen.split(' ')[0].replace(/[^a-z]/gi, '').length;
const rows = readFileSync(process.argv[2], 'utf8').trim().split('\n').slice(1).map(l => l.split(','))
  .filter(r => !/mate/i.test(r[7])).sort((a, b) => a[3] - b[3]);
const kinds = { take: [], choose: [], save: [], land: [] };
for (const [id, start, line, rating] of rows) {
  const moves = line.split(' '), chess = new Chess(start), me = chess.turn();
  const slipped = chess.move(toMove(moves[0])), fen = chess.fen();
  const all = chess.moves({ verbose: true }), best = all.find(m => toUci(m) === moves[1]);
  if (!best?.captured || VALUE[best.captured] < 3 || chess.inCheck()) continue;
  const free = !chess.attackers(best.to, me).length, takes = all.filter(m => m.captured);
  const bad = takes.filter(m => m.to !== best.to && VALUE[m.piece] > VALUE[m.captured] && chess.attackers(m.to, me).length);
  const base = { id, rating: Number(rating), size: count(start) };
  if (free) (bad.length >= 2 ? kinds.choose : takes.length <= 2 ? kinds.take : []).push({ ...base, fen, last: moves[0], want: moves[1], traps: bad.map(m => m.san) });
  if (new Chess(start).inCheck()) continue;
  const was = loose(start, me).some(p => p.square === best.to);
  if (slipped.to === best.to && !slipped.captured) kinds.land.push({ ...base, fen: start, last: null, tempt: moves[0] });
  else if (was && slipped.to !== best.to) kinds.save.push({ ...base, fen: start, last: null, tempt: moves[0], piece: best.to });
}
const judge = async (kind, list) => {
  const engine = nodeEngine(), out = [];
  for (const p of list) {
    if (out.length >= 14) break;
    const e = await evaluate(engine, p.fen, { movetime: 350 });
    if (e.mate !== null || e.cp < (p.want ? 150 : -130) || e.cp > (p.want ? 1500 : 500)) continue;
    if (p.want && e.pv[0] !== p.want) continue;
    const hint = hintFor(p.fen, e);
    if (kind === 'save' && hint.theme !== 'hanging') continue;
    if (p.want && hint.theme !== 'capture') continue;
    if (p.tempt) {
      const next = new Chess(p.fen); next.move(toMove(p.tempt));
      const after = await evaluate(engine, next.fen(), { movetime: 350 });
      if (!isBigMistake(p.tempt, e, after, next.fen())) continue;
      p.cost = Math.round(loss(e, after)); p.temptSan = new Chess(p.fen).move(toMove(p.tempt)).san;
    }
    out.push({ ...p, best: hint.san, hint: hint.answer, before: { cp: e.cp, mate: null, pv: e.pv.slice(0, 7) } });
  }
  engine.quit();
  return [kind, out];
};
console.error(Object.fromEntries(Object.entries(kinds).map(([k, v]) => [k, v.length])));
console.log(JSON.stringify(Object.fromEntries(await Promise.all(Object.entries(kinds).map(([k, v]) => judge(k, v.slice(0, 60)))))));
