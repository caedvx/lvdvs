import test from 'node:test';
import assert from 'node:assert/strict';
import { explainMistake, hintFor, loose, swing } from '../site/js/coach.js';
import { analyseGame, isBigMistake, positions, readGame, splitPgn } from '../site/js/study.js';
import { boardTokens, flipMove, moveOdds, pickMove } from '../site/js/maia.js';
import { readFileSync } from 'node:fs';
import { nextDrill, schedule } from '../site/js/store.js';
import { Engine } from '../site/js/engine.js';
import { Chess } from '../site/vendor/chess.js';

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
