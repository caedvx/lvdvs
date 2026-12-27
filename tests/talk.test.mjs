import test from 'node:test';
import assert from 'node:assert/strict';
import { GRADES } from '../site/js/grade.js';
import { positions } from '../site/js/study.js';
import { makeLesson, shouldHave } from '../site/js/lesson.js';
import { comment, greet, say } from '../site/js/talk.js';

const game = (moves, chance, more = {}) => {
  const g = { moves: moves.split(' '), me: 'w', result: '1-0', drills: [], chance, ...more };
  g.pos = positions(g);
  return g;
};

test('every grade has something to say for both sides, never the same twice in a row', () => {
  for (const k of Object.keys(GRADES)) for (const mine of [true, false]) {
    const lines = Array.from({ length: 6 }, (_, n) => comment(k, mine, n, ['Fact.']));
    assert.ok(lines.every(l => l.includes('Fact.') && !/undefined|null/.test(l)), k);
    if (new Set(lines).size > 1) assert.ok(lines.every((l, i) => !i || l !== lines[i - 1]), k);
  }
});

test('a question waits until the facts are told', () => {
  assert.equal(comment('blunder', false, 0, ['They leave a rook.']), 'A big mistake by them! They leave a rook. What can you do with it?');
});

test('a move comment follows the board and the win chance', () => {
  const g = game('e2e4 e7e5 d1h5 b8c6 f1c4 g8f6 h5f7', [50, 50, 50, 50, 50, 50, 100, 100]);
  const grades = ['book', 'book', 'good', 'best', 'good', 'blunder', 'best'];
  assert.match(say(g, 5, { grades, pos: g.pos }), /^A big mistake by them!.*You are winning now\. What can you do with it\?$/);
  assert.match(say(g, 6, { grades, pos: g.pos }), /^Checkmate! That is how/);
  assert.match(greet(g, { grades, pos: g.pos }), /quick/);
});

test('the opening line tells how the game went', () => {
  const twenty = Array.from({ length: 5 }, () => 'g1f3 g8f6 f3g1 f6g8').join(' ');
  const told = (chance, result, drills = []) => { const g = game(twenty, chance, { result, drills }); return greet(g, { grades: Array(20).fill('good'), pos: g.pos }); };
  const line = f => Array.from({ length: 21 }, (_, i) => f(i));
  assert.match(told(line(i => 50 + i * 2), '1-0'), /yours from the opening/);
  assert.match(told(line(i => (i < 8 ? 10 : 90)), '1-0'), /comeback/);
  assert.match(told(line(i => (i < 11 ? 90 : 10)), '0-1', [{ ply: 10, loss: 80 }]), /winning game here\. It turned on move 6\..*one moment to look at: move 6/);
  assert.match(told(line(() => 95), '0-1'), /not because of the position/);
  assert.match(told(line(() => 50), '1/2-1/2'), /draw/i);
  assert.match(told(line(() => 50), '*'), /together/);
});

test('a game that is not analysed yet gets plain facts, not a crash', () => {
  const g = game('e2e4 e7e5', null, { drills: [] });
  assert.equal(greet(g, { grades: null, pos: g.pos }), '');
  assert.match(say(g, 0, { grades: null, pos: g.pos }), /centre/);
});

test('the better move comes with a reason from the board', () => {
  const tell = (fen, uci, before, after) => shouldHave(makeLesson(fen, uci, before, after), before, after);
  const mate = tell('6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1', 'a1b1', { cp: 9990, mate: 1, pv: ['a1a8'] }, { cp: 0, mate: null, pv: ['g7g6'] });
  assert.deepEqual([mate.san, mate.why], ['Ra8#', 'It is checkmate.']);
  const free = tell('4k3/8/8/3n4/8/8/8/3QK3 w - - 0 1', 'e1f1', { cp: 900, mate: null, pv: ['d1d5'] }, { cp: -550, mate: null, pv: ['d5e3', 'f1e2', 'e3d1'] });
  assert.equal(free.san, 'Qxd5');
  assert.match(free.why, /which nothing guards\..*You win a piece\./);
  const check = tell('r3k3/8/8/8/8/8/3P1PPP/R5K1 w - - 0 1', 'a1b1', { cp: 0, mate: null, pv: ['g2g3', 'a8a1'] }, { cp: 9980, mate: 1, pv: ['a8a1'] });
  assert.match(check.why, /this does not|rules out|win chance/);
});
