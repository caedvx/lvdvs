import { makeLesson } from './lesson.js';
import { Chess } from '../vendor/chess.js';

const START = new Chess().fen();
export const HABITS = {
  ignored: { name: 'Attacked pieces left alone', kinds: ['ignored'], ask: 'Which of your pieces did their last move attack?',
    fix: 'After every move of theirs, find what it attacks now. Only then look at your own plan.' },
  reply: { name: 'Their reply not checked', kinds: ['forcing', 'fork', 'mated'], ask: 'If you play your move, what is their best check or capture?',
    fix: 'Pick your move, then look at it from their side: checks first, captures next.' },
  capture: { name: 'Free pieces not taken', kinds: ['capture', 'matein'], ask: 'Is anything of theirs free to take?',
    fix: 'Look at every capture before you look at anything else.' },
  landed: { name: 'Pieces put where they can be taken', kinds: ['landed'], ask: 'Who can take your piece on its new square?',
    fix: 'Before you let go, count who attacks that square and who guards it.' },
  unguarded: { name: 'Guards moved away', kinds: ['unguarded', 'opened'], ask: 'What does the piece you want to move protect?',
    fix: 'Before a piece leaves, check what it guards and what stands behind it.' },
  castle: { name: 'King left in the middle', kinds: [], ask: 'What still stands between you and castling?',
    fix: 'Bring out one knight and one bishop on the king side, then castle. Aim for move 8.' },
};
const OF_KIND = Object.fromEntries(Object.entries(HABITS).flatMap(([k, h]) => h.kinds.map(x => [x, k])));
const seen = new WeakMap();

export function habitOf(drill) {
  if (!seen.has(drill)) seen.set(drill, OF_KIND[makeLesson(drill.fen, drill.played, drill.before, drill.after).kind] ?? null);
  return seen.get(drill);
}

const CASTLE = /^e1[gc]1$|^e8[gc]8$/;
function keptKing(game) {
  if ((game.start ?? START) !== START) return false;
  const mine = game.moves.filter((_, i) => (i % 2 === 0) === (game.me === 'w')).slice(0, 12);
  return mine.length === 12 && !mine.some(m => CASTLE.test(m));
}

export function habitsIn(game) {
  const count = {};
  for (const d of game.drills) { const h = habitOf(d); if (h) count[h] = (count[h] ?? 0) + 1; }
  if (keptKing(game)) count.castle = 1;
  return count;
}

// Habits by what they cost lately, worst first. `games` is newest first; `per` runs oldest to newest.
export function tally(games) {
  const rows = games.map(g => [habitsIn(g), g]);
  return Object.keys(HABITS).map(key => {
    const per = rows.map(([c]) => c[key] ?? 0).reverse();
    const total = per.reduce((a, b) => a + b, 0);
    const cost = rows.slice(0, 20).reduce((sum, [c, g]) => sum + (key === 'castle' ? 8 * (c.castle ?? 0) : g.drills.filter(d => habitOf(d) === key).reduce((a, d) => a + Math.max(d.loss, 10), 0)), 0);
    return { key, ...HABITS[key], per, total, cost, trend: trendOf(per) };
  }).filter(h => h.total).sort((a, b) => b.cost - a.cost);
}

const mean = list => list.reduce((a, b) => a + b, 0) / list.length;
function trendOf(per) {
  if (per.length < 8) return null;
  const now = mean(per.slice(-5)), then = mean(per.slice(0, -5));
  if (!now) return 'gone';
  return now <= then * 0.6 ? 'better' : now >= then * 1.5 ? 'worse' : null;
}
