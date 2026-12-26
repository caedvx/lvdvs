import test from 'node:test';
import assert from 'node:assert/strict';
import { explainMistake, hintFor, loose, swing } from '../site/js/coach.js';
import { analyseGame, isBigMistake, positions, readGame, splitPgn } from '../site/js/study.js';
import { boardTokens, flipMove, moveOdds, pickMove } from '../site/js/maia.js';
import { readFileSync } from 'node:fs';
import { nextDrill, schedule } from '../site/js/store.js';
import { Engine } from '../site/js/engine.js';
import { Chess } from '../site/vendor/chess.js';
import { makeLesson, walkLine } from '../site/js/lesson.js';
import { gradeMove, pack, readOpening, unpack } from '../site/js/grade.js';
import { habitsIn, tally } from '../site/js/habits.js';
import { readAnswer, verify } from '../site/js/tutor.js';
import { mapToFen, placementToMap, problem, tidyFen } from '../site/js/setup.js';

const after = (fen, m) => { const c = new Chess(fen); c.move(m); return c.fen(); };
const KNIGHT_FREE = '4k3/8/8/3n4/8/8/8/3QK3 w - - 0 1';

test('swing counts a free capture and an even trade', () => {
  assert.equal(swing(KNIGHT_FREE, ['d1d5']).first, 3);
  assert.equal(swing('4k3/8/4p3/3n4/8/8/8/3RK3 w - - 0 1', ['d1d5', 'e6d5']).first, -2);
});

test('loose finds unguarded and cheaply attacked pieces only', () => {
  assert.deepEqual(loose(KNIGHT_FREE, 'b').map(p => p.square), ['d5']);
  assert.deepEqual(loose('4k3/8/4p3/3n4/8/8/8/3RK3 w - - 0 1', 'b'), []);
  assert.deepEqual(loose('4k3/8/4p3/3n4/4P3/8/8/4K3 w - - 0 1', 'b').map(p => p.square), ['d5']);
});

test('hint names a free capture without giving the move in the question', () => {
  const h = hintFor(KNIGHT_FREE, { cp: 900, mate: null, pv: ['d1d5'] });
  assert.equal(h.theme, 'capture');
  assert.doesNotMatch(h.question, /d5|Q/);
  assert.match(h.answer, /Qxd5\+? takes the knight on d5/);
});

test('mate in one hint', () => {
  const h = hintFor('6k1/5ppp/8/8/8/8/8/R3K3 w - - 0 1', { cp: 9990, mate: 1, pv: ['a1a8'] });
  assert.equal(h.theme, 'mate');
  assert.match(h.answer, /Ra8# is checkmate/);
});

test('moving a queen onto an attacked square is explained as hanging', () => {
  const fen = '4k3/8/2p5/8/8/8/8/3QK3 w - - 0 1';
  const w = explainMistake(fen, 'd1d5', { cp: 800, mate: null, pv: ['d1d6'] }, { cp: 300, mate: null, pv: ['c6d5'] });
  assert.equal(w.theme, 'hanging');
  assert.deepEqual(w.focus, ['d5']);
  assert.match(w.answer, /cxd5 wins the queen/);
});

test('stalemate is explained when winning', () => {
  const fen = '7k/8/8/6Q1/8/8/8/K7 w - - 0 1';
  const w = explainMistake(fen, 'g5g6', { cp: 9950, mate: 5, pv: ['a1b2'] }, { cp: 0, mate: null, pv: [] });
  assert.match(w.focusText, /stalemate/);
});

test('big mistakes: dropped queen while far ahead counts, best move never does', () => {
  const fen = '4k3/8/2p5/8/8/8/R7/R2QK3 w - - 0 1';
  const a = after(fen, 'Qd5');
  assert.ok(isBigMistake('d1d5', { cp: 2500, mate: null, pv: ['a2a8'] }, { cp: -1000, mate: null, pv: ['c6d5'] }, a));
  assert.ok(!isBigMistake('d1d5', { cp: 0, mate: null, pv: ['d1d5'] }, { cp: 900, mate: null, pv: ['c6d5'] }, a));
});

test('Maia sees Black positions flipped to the mover', () => {
  const e4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
  const mirrored = 'rnbqkbnr/pppp1ppp/8/4p3/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  assert.deepEqual(boardTokens(e4), boardTokens(mirrored));
  assert.equal(flipMove('e7e8q'), 'e2e1q');
});

test('odds cover exactly the legal moves, promotions included', () => {
  const index = JSON.parse(readFileSync(new URL('../site/vendor/maia/moves.json', import.meta.url)));
  const fen = '8/8/8/8/8/k7/p7/2K5 b - - 0 1';
  const logits = new Float32Array(Object.keys(index).length);
  logits[index.a7a8q] = 5;
  const odds = moveOdds(fen, logits, index);
  assert.equal(odds.length, new Chess(fen).moves().length);
  assert.equal(odds[0].uci, 'a2a1q');
  assert.ok(Math.abs(odds.reduce((s, o) => s + o.p, 0) - 1) < 1e-6);
});

test('move choice follows the odds and drops the far tail', () => {
  const odds = [{ uci: 'a', p: 0.6 }, { uci: 'b', p: 0.36 }, { uci: 'c', p: 0.04 }];
  assert.equal(pickMove(odds, () => 0.1), 'a');
  assert.equal(pickMove(odds, () => 0.9), 'b');
  assert.equal(pickMove(odds, () => 0.99999), 'b');
});

test('failed drills come back first, solved ones wait', () => {
  const now = 1e12;
  const drills = [{ id: 'a', theme: 'mate', loss: 20 }, { id: 'b', theme: 'mate', loss: 50 }, { id: 'c', theme: 'capture', loss: 90 }];
  const progress = { a: schedule(undefined, false, now), c: schedule(undefined, true, now) };
  assert.equal(nextDrill(drills, progress, { now }).id, 'a');
  assert.equal(nextDrill(drills, progress, { now, recent: ['a'] }).id, 'b');
  assert.equal(nextDrill(drills, progress, { now, theme: 'capture' }), null);
  assert.equal(nextDrill(drills, progress, { now: now + 2 * 86400000, theme: 'capture' }).id, 'c');
});

test('engine queue runs one search at a time and keeps the last score', async () => {
  const sent = [];
  const e = new Engine(t => sent.push(t));
  const a = e.search('A'), b = e.search('B', { multipv: 2 });
  e.receive('readyok');
  assert.equal(sent.filter(s => s.startsWith('go')).length, 1);
  e.receive('info depth 5 seldepth 6 multipv 1 score cp 20 nodes 1 pv e2e4\ninfo depth 6 seldepth 7 multipv 1 score mate 2 nodes 1 pv d2d4 d7d5\nbestmove d2d4');
  const r = await a;
  assert.equal(r.mate, 2);
  assert.equal(r.pv[0], 'd2d4');
  e.receive('info depth 5 seldepth 6 multipv 2 score cp -9 nodes 1 pv a2a3\ninfo depth 5 seldepth 6 multipv 1 score cp 9 nodes 1 pv e2e4\nbestmove e2e4');
  assert.deepEqual((await b).lines.map(l => l.cp), [9, -9]);
});

test('analysis keeps player names next to the win chances', async () => {
  const g = readGame('[White "Ann"]\n[Black "caedvx"]\n[Result "0-1"]\n\n1. f3 e5 2. g4 Qh4# 0-1', 'caedvx');
  const fake = { search: async fen => ({ cp: 0, mate: null, pv: [new Chess(fen).moves({ verbose: true }).map(m => m.from + m.to)[0]] }) };
  const r = await analyseGame(fake, g);
  assert.equal(r.white, 'Ann');
  assert.equal(r.chance.length, 5);
  assert.equal(r.chance.at(-1), 0);
});

test('PGN split and side detection', () => {
  const pgn = '[Event "x"]\n[White "Ann"]\n[Black "caedvx"]\n[Result "0-1"]\n\n1. f3 e5 2. g4 Qh4# 0-1\n';
  const list = splitPgn(pgn + '\n' + pgn);
  assert.equal(list.length, 2);
  const g = readGame(list[0], 'Caedvx');
  assert.equal(g.me, 'b');
  assert.equal(positions(g).at(-1).san, 'Qh4#');
});

test('a lesson says why the move fails and walks both lines', () => {
  const l = makeLesson('4k3/8/2p5/8/8/8/8/3QK3 w - - 0 1', 'd1d5', { cp: 800, mate: null, pv: ['d1d6'] }, { cp: 300, mate: null, pv: ['c6d5'] });
  assert.match(l.why, /d5 is covered by their pawn on c6/);
  assert.equal(l.kind, 'landed');
  assert.deepEqual(l.played.map(s => s.san), ['Qd5', 'cxd5']);
  assert.equal(l.played[1].net, -9);
  assert.equal(l.better[0].san, 'Qd6');
});

test('a capture that can still be taken back does not end a line as lost material', () => {
  const l = makeLesson('4k3/8/4p3/3p4/8/2N5/8/4K3 w - - 0 1', 'e1e2', { cp: 50, mate: null, pv: ['e1f2'] }, { cp: -40, mate: null, pv: ['e8e7', 'c3d5'] });
  assert.equal(l.lost, 0);
});

test('move numbers follow a position with Black to move', () => {
  const steps = walkLine('4k3/8/8/3n4/8/8/8/3QK3 b - - 0 31', ['d5f4', 'd1d2'], 'b');
  assert.deepEqual(steps.map(s => s.no), ['31…', '32.']);
});

test('set-up positions are checked before play', () => {
  assert.equal(problem(tidyFen('8/8/4k3/8/8/3QK3/8/8 w')), null);
  assert.match(problem(tidyFen('8/8/8/8/8/3QK3/8/8 w')), /exactly one king/);
  assert.match(problem(tidyFen('P7/8/4k3/8/8/3QK3/8/8 w')), /Pawns/);
  assert.match(problem(tidyFen('4k3/8/8/8/8/8/4R3/4K3 w')), /not to move is in check/);
  assert.match(problem(tidyFen('7k/5Q2/6K1/8/8/8/8/8 b')), /stalemate/);
  assert.match(problem(tidyFen('hello')), /not a chess position/);
  const start = new Chess().fen();
  assert.equal(mapToFen(placementToMap(start), 'w'), start);
});

test('coach text keeps true sentences and drops invented ones', () => {
  const fen = 'r1bqkb1r/ppp2ppp/2n2n2/3Pp3/3P4/2N2N2/PPP2PPP/R1BQKB1R b KQkq - 0 5';
  const next = after(fen, 'Nb4');
  const facts = { better: 'you Nfxd5: You take the pawn.', to: 'b4' };
  const say = t => verify(t, facts, fen, next, 'b');
  assert.equal(say('Your knight on c6 was the only guard of your e5 pawn.'), 'Your knight on c6 was the only guard of your e5 pawn.');
  assert.equal(say('Their queen on h5 attacks you from far away. Capturing with Nfxd5 was the way to go.'), 'Capturing with Nfxd5 was the way to go.');
  assert.equal(say('Their knight on c6 is in trouble right now.'), '');
  assert.equal(say('You should have played Qh4 here instead.'), '');
  assert.equal(say(undefined), '');
  assert.deepEqual(readAnswer('```json\n{"moves":[{"n":1,"text":"a"},null]}\n```'), [{ n: 1, text: 'a' }]);
  assert.deepEqual(readAnswer('sorry'), []);
});

test('taking the right piece with the wrong one is not called a missed capture', () => {
  const l = makeLesson('r1b2rk1/1p3ppp/1n3n2/p2p4/2P2N2/P4NP1/1P1qBP1P/R3K2R w - - 0 16', 'e1d2', { cp: -20, mate: null, pv: ['f3d2', 'f8e8'] }, { cp: 210, mate: null, pv: ['b6c4', 'd2c1'] });
  assert.match(l.why, /Both moves take their queen, but Nxd2 was the better way\. Now Nxc4\+ comes/);
  assert.doesNotMatch(l.why, /could have won/);
});

const grade = (before, after, more = {}) => gradeMove({ fen: new Chess().fen(), uci: 'e2e4', before: { cp: before, mate: null, pv: ['d2d4'] }, after: { cp: after, mate: null, pv: [] }, ...more });

test('grades follow the chess.com bands', () => {
  assert.equal(grade(30, -28), 'excellent');
  assert.equal(grade(30, 0), 'good');
  assert.equal(grade(30, 50), 'inaccuracy');
  assert.equal(grade(30, 130), 'mistake');
  assert.equal(grade(30, 400), 'blunder');
  assert.equal(grade(-500, 1200, { slip: true, thrown: 9 }), 'blunder');
  assert.equal(gradeMove({ fen: new Chess().fen(), uci: 'e2e4', before: { cp: 30, mate: null, pv: ['e2e4'] }, after: { cp: -30 } }), 'best');
});

test('a missed gift is a miss, an only move forced, a sound sacrifice brilliant', () => {
  const gift = { fen: KNIGHT_FREE, uci: 'e1f1', before: { cp: 700, mate: null, pv: ['d1d5'] }, after: { cp: -120, mate: null, pv: ['d5f6'] } };
  assert.equal(gradeMove({ ...gift, gift: 40 }), 'miss');
  assert.equal(gradeMove({ fen: '7k/8/8/8/8/8/1q6/K7 w - - 0 1', uci: 'a1b2', before: { cp: 0, mate: null, pv: ['a1b2'] }, after: { cp: 0 } }), 'forced');
  const sac = { fen: '6k1/5ppp/8/8/8/3B4/5PPP/6K1 w - - 0 1', uci: 'd3h7', before: { cp: 200, mate: null, pv: ['d3h7'] }, after: { cp: -200 }, second: 0 };
  assert.equal(gradeMove(sac), 'brilliant');
});

test('grades pack to one letter a move and refuse anything else', () => {
  assert.deepEqual(unpack(pack(['best', 'blunder', 'book']), 3), ['best', 'blunder', 'book']);
  assert.equal(unpack('b<s', 3), null);
  assert.equal(unpack('bb', 3), null);
});

test('the opening book names a game', () => {
  const book = JSON.parse(readFileSync(new URL('../site/data/openings.json', import.meta.url)));
  const g = readGame('[White "a"]\n[Black "b"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bc4 h5 4. Ke2 *', 'a');
  assert.deepEqual(readOpening(positions(g), book), { count: 5, name: 'Italian Game' });
});

test('habits: an ignored attack and a king that never castles are counted', () => {
  const shuffle = 'g1f3 g8f6 f3g1 f6g8'.split(' ');
  const g = { me: 'w', start: new Chess().fen(), moves: Array.from({ length: 24 }, (_, i) => shuffle[i % 4]), drills: [
    { fen: '4k3/8/4p3/3p4/8/2N5/8/4K3 w - - 0 1', played: 'e1e2', loss: 30, before: { cp: 50, mate: null, pv: ['e1f2'] }, after: { cp: 300, mate: null, pv: ['e8e7'] } }] };
  assert.equal(habitsIn(g).castle, 1);
  assert.equal(habitsIn({ ...g, moves: g.moves.slice(0, 10) }).castle, undefined);
  assert.equal(tally([g, g])[0].per.length, 2);
});

test('a queen left to be taken is a big mistake even when the game stays won', () => {
  const next = after('4k3/8/4p3/3p4/2Q5/8/4PPPP/4K3 w - - 0 1', 'h3');
  assert.equal(isBigMistake('h2h3', { cp: 1000, mate: null, pv: ['c4c8'] }, { cp: -790, mate: null, pv: ['d5c4', 'e1d2'] }, next), true);
});
