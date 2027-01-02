import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Chess } from '../site/vendor/chess.js';
import { hintFor, loose, toMove } from '../site/js/coach.js';
import { betterLine } from '../site/js/lesson.js';
import { HABITS } from '../site/js/habits.js';
import { Session, following, mergeLearn, nextLesson, pickYours } from '../site/js/learn.js';

const unit = JSON.parse(readFileSync(new URL('../site/data/unit-1.json', import.meta.url)));
const other = c => (c === 'w' ? 'b' : 'w');

test('what the coach says about a board is true', () => {
  for (const l of unit.lessons) for (const s of l.show) {
    const c = new Chess(s.fen), where = `${l.id}: ${s.text}`;
    const guards = sq => c.attackers(sq, c.get(sq).color).length, hits = sq => c.attackers(sq, other(c.get(sq).color)).length;
    for (const sq of s.free ?? []) assert.ok(hits(sq) && !guards(sq), where);
    for (const sq of s.guarded ?? []) assert.ok(hits(sq) && guards(sq), where);
    for (const sq of s.hanging ?? []) assert.ok(loose(s.fen, c.get(sq).color).some(p => p.square === sq), where);
    for (const sq of s.safe ?? []) assert.ok(!hits(sq), where);
    for (const [uci] of s.arrows ?? []) {
      const from = c.get(uci.slice(0, 2));
      const f = s.fen.split(' ');
      f[1] = from.color;
      const line = new Chess(f.join(' ')), legal = line.moves({ verbose: true }).some(m => m.from + m.to === uci);
      assert.ok(legal || c.attackers(uci.slice(2), from.color).includes(uci.slice(0, 2)), `${where} ${uci}`);
    }
  }
});

test('every position can be played, hinted and explained', () => {
  const ids = [];
  for (const l of unit.lessons) {
    assert.ok(HABITS[l.habit] && l.tries.length === 4 && l.spare.length === 3);
    new Chess(l.play.fen);
    for (const p of [...l.tries, ...l.spare]) {
      ids.push(p.id);
      const hint = hintFor(p.fen, p.before);
      if (['free', 'trap'].includes(l.id)) assert.equal(hint.theme, 'capture', p.id);
      if (l.id === 'save') assert.equal(hint.theme, 'hanging', p.id);
      assert.equal(!!p.tempt, ['save', 'land'].includes(l.id));
      if (p.tempt) new Chess(p.fen).move(toMove(p.tempt));
      assert.ok(betterLine(p.fen, p.before).length);
    }
  }
  assert.equal(new Set(ids).size, 28);
});

const lesson = unit.lessons[0];
test('a lesson shows first, then asks, and ends when all is solved', () => {
  const s = new Session(lesson, lesson.spare);
  assert.equal(s.total, 7);
  for (let i = 0; i < 3; i++) { assert.equal(s.item.kind, 'show'); s.next(); }
  while (!s.over) { s.solved(true, true); s.next(); }
  assert.deepEqual(s.result(5), { done: 5, first: 7, of: 7 });
});

test('a position whose answer was shown comes again and never counts as first try', () => {
  const s = new Session(lesson, []);
  s.at = 3;
  const id = s.item.id;
  s.solved(false, false); s.next();
  for (let i = 0; i < 3; i++) { s.solved(true, true); s.next(); }
  assert.equal(s.item.id, id);
  assert.equal(s.over, false);
  s.solved(true, true); s.next();
  assert.equal(s.over, true);
  assert.equal(s.first, 3);
});

test('your own mistakes come first, course positions fill the rest', () => {
  const d = (id, habit, loss) => ({ id, habit, loss, fen: 'x' }), of = x => x.habit;
  const list = [d('a', 'capture', 20), d('b', 'capture', 60), d('c', 'landed', 90), d('e', 'capture', 99)];
  const got = pickYours(lesson, list, of, { e: { due: 10 } }, new Set(), 3, 5);
  assert.deepEqual(got.map(x => x.id), ['b', 'a', lesson.spare[0].id]);
  assert.deepEqual(got.map(x => !!x.mine), [true, true, false]);
  assert.equal(pickYours(lesson, [], of).length, 3);
});

test('the next lesson and what two devices agree on', () => {
  assert.equal(nextLesson(unit, {}).id, 'free');
  assert.equal(nextLesson([unit, { lessons: [{ id: 'later' }] }], Object.fromEntries(unit.lessons.map(l => [l.id, { done: 1 }]))).id, 'later');
  assert.deepEqual(pickYours({ spare: [] }, [{ id: 'x', loss: 9 }], () => 'capture'), []);
  assert.equal(nextLesson(unit, { free: { done: 1 } }).id, 'trap');
  assert.equal(nextLesson(unit, Object.fromEntries(unit.lessons.map(l => [l.id, { done: 1 }]))), null);
  const a = { done: 5, first: 3, of: 7 }, b = { done: 9, first: 6, of: 7, played: true };
  assert.deepEqual(mergeLearn(a, b), mergeLearn(b, a));
  assert.deepEqual(mergeLearn({ played: true }, a), { ...a, played: true });
});

test('after a lesson comes the next one in the same unit', () => {
  const units = [{ lessons: [{ id: 'a' }, { id: 'b' }] }, { lessons: [{ id: 'c' }, { id: 'd' }] }], done = { done: 1 };
  assert.equal(following(units, 'c', { c: done }).id, 'd');
  assert.equal(following(units, 'd', { c: done, d: done }).id, 'a');
  assert.equal(following(units, 'd', { a: done, b: done, c: done, d: done }), null);
});
