// Has Stockfish look again, longer, at every position of every unit. Run before a unit is published.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { Chess } from '../site/vendor/chess.js';
import { toMove } from '../site/js/coach.js';
import { evaluate, isBigMistake, loss } from '../site/js/study.js';
import { nodeEngine } from './engine-node.mjs';

const read = (dir => (existsSync(dir) ? readdirSync(dir).filter(f => /^unit-/.test(f)).map(f => JSON.parse(readFileSync(new URL(f, dir)))) : []));
const only = process.argv[2];
const units = ['../site/data/', '../private/lessons/'].flatMap(d => read(new URL(d, import.meta.url))).filter(u => !only || u.id === only);
const lessons = units.flatMap(u => u.lessons);
// A plan names the move that starts it. Clicking a square needs no engine, tests/structure.test.mjs covers that.
const list = lessons.flatMap(l => [...l.tries, ...l.spare].filter(p => p.before || p.move || p.claim || p.threat || p.options?.some(o => o.move)).map(p => ({ ...p, lesson: l.id })));
const workers = Math.max(2, Math.min(8, availableParallelism() - 4));
let bad = 0;
await Promise.all([...Array(workers).keys()].map(async w => {
  const engine = nodeEngine();
  for (const p of list.filter((_, i) => i % workers === w)) {
    const now = await evaluate(engine, p.fen, { movetime: 1200 });
    const play = async uci => { const c = new Chess(p.fen); c.move(toMove(uci)); return [await evaluate(engine, c.fen(), { movetime: 1200 }), c.fen()]; };
    const first = p.move ?? p.before?.pv[0], faults = [];
    const best = first && (await play(first))[0];
    if (best && loss(now, best) >= 7) faults.push(`the answer loses ${Math.round(loss(now, best))}`);
    if (p.tempt) { const [after, fen] = await play(p.tempt); if (!isBigMistake(p.tempt, now, after, fen)) faults.push('the bad move is not bad'); }
    for (const o of p.options ?? []) if (o.move) { const [after] = await play(o.move), cost = loss(now, after); if (o.good ? cost >= 5 : cost < 7) faults.push(`${o.good ? 'the answer' : 'wrong option'} ${o.move} loses ${cost.toFixed(1)}`); }
    // Who is better: at least half a pawn for a side, at most that for even. Centipawns are for the side to move.
    if (p.claim) { const cp = (now.mate ? Math.sign(now.mate) * 9999 : now.cp) * (p.fen.split(' ')[1] === 'w' ? 1 : -1); if (p.claim === '=' ? Math.abs(cp) > 50 : (p.claim === 'w' ? cp : -cp) < 50) faults.push(`claims ${p.claim}, engine says ${cp}`); }
    // What they want: their move if they could play right now.
    if (p.threat) { const f = p.fen.split(' '); f[1] = f[1] === 'w' ? 'b' : 'w'; f[3] = '-'; const free = f.join(' '), c = new Chess(free), mine = await evaluate(engine, free, { movetime: 1200 }); c.move(toMove(p.threat)); const cost = loss(mine, await evaluate(engine, c.fen(), { movetime: 1200 })); if (cost >= 5) faults.push(`their ${p.threat} loses ${cost.toFixed(1)}, best ${mine.pv[0]}`); }
    if (faults.length) { bad++; console.log(p.lesson, p.id, faults.join(', ')); }
  }
  engine.quit();
}));
console.log(`${list.length} positions, ${bad} with faults`);
process.exitCode = bad ? 1 : 0;
