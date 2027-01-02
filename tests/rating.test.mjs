import { test } from 'node:test';
import assert from 'node:assert/strict';
import { anchorFrom, convert, evidence, poolOf, toRapid, track, update } from '../site/js/rating.js';
import { GRADES } from '../site/js/grade.js';
import { readGame } from '../site/js/study.js';

const NOW = Date.parse('2027-01-02T12:00:00Z'), DAY = 86400000;
const game = (more = {}) => ({ date: '2026-12-30', me: 'w', result: '1-0', whiteElo: 600, blackElo: 620, timeControl: '600', moves: Array(40), ...more });
const many = (n, more) => Array.from({ length: n }, () => game(more));

test('the update is the one from Glickman\'s paper', () => {
  // His example: 1500 (200) beats 1400 (30), loses to 1550 (100) and 1700 (300). Game by game lands close to his 1464 (151).
  let s = { r: 1500, rd: 200 };
  for (const e of [{ foe: 1400, rd: 30, score: 1 }, { foe: 1550, rd: 100, score: 0 }, { foe: 1700, rd: 300, score: 0 }]) s = update(s, e);
  assert.ok(Math.abs(s.r - 1464) < 8, String(s.r));
  assert.ok(Math.abs(s.rd - 151.4) < 3, String(s.rd));
});

test('scales follow the table, and say when they leave it', () => {
  assert.deepEqual([convert('lichessRapid', 1420, 50).value, convert('fide', 1420, 50).value, convert('uscf', 1420, 50).value], [1740, 1670, 1420]);
  assert.equal(convert('lichessRapid', 1420, 50).rough, false);
  const low = convert('lichessRapid', 640, 80);
  assert.equal(low.rough, true);
  assert.ok(low.value > 1100 && low.value < 1290);
  assert.equal(convert('fide', 640, 80), null);
  assert.ok(convert('bullet', 300, 80).value >= 100);
  assert.equal(toRapid('blitz', 1200), 1420);
});

test('a range is wider on a converted scale', () => {
  const [own, other] = [convert('rapid', 900, 80), convert('lichessRapid', 900, 80)];
  assert.ok(other.high - other.low > own.high - own.low);
});

test('time controls land in chess.com\'s pools', () => {
  assert.deepEqual(['60', '120+1', '180', '300+5', '600', '900+10', '1/86400', '-', '?', undefined].map(poolOf), ['bullet', 'bullet', 'blitz', 'blitz', 'rapid', 'rapid', null, null, null, null]);
});

test('bots, daily games, helped games and other sites do not count', () => {
  assert.equal(evidence(game({ timeControl: '-' })), null);
  assert.equal(evidence(game({ timeControl: '?' })), null);
  assert.equal(evidence(game({ timeControl: '1/86400' })), null);
  assert.equal(evidence(game({ level: 600 })), null);
  assert.equal(evidence(game({ site: 'lichess' })), null);
  assert.equal(evidence(game({ result: '*' })), null);
  assert.equal(evidence(game({ blackElo: null })), null);
  assert.equal(evidence(game({ me: null })), null);
  assert.equal(evidence(game({ level: 700, rated: true, me: 'b' })).score, 0);
});

test('no games means no level', () => {
  assert.equal(track([], null, NOW), null);
  assert.equal(track([game({ timeControl: '-' })], null, NOW), null);
});

test('winning raises the level, losing lowers it, more games narrow it', () => {
  const won = track(many(6), null, NOW), lost = track(many(6, { result: '0-1' }), null, NOW), one = track(many(1), null, NOW);
  assert.ok(won.r > 800 && lost.r < 500);
  assert.ok(won.rd < one.rd);
  assert.deepEqual([one.settled, won.settled], [false, true]);
});

test('order in the list does not matter', () => {
  const list = [game({ date: '2026-12-01', added: 1 }), game({ date: '2026-12-09', result: '0-1', added: 2 }), game({ date: '2026-12-09', added: 3 })];
  assert.equal(track(list, null, NOW).r, track([...list].reverse(), null, NOW).r);
});

test('chess.com\'s number replaces older games, later ones move it', () => {
  const anchor = { r: 610, rd: 60, at: Date.parse('2026-12-20T10:00:00Z') };
  const old = many(8, { date: '2026-12-10' });
  assert.equal(Math.round(track(old, anchor, anchor.at).r), 610);
  assert.ok(track([...old, game()], anchor, NOW).r > 610);
  assert.equal(track([], anchor, NOW).settled, true);
  assert.ok(track([], anchor, NOW).rd > 60);
});

test('the public stats give rapid first and survive gaps', () => {
  assert.deepEqual(anchorFrom({ chess_rapid: { last: { rating: 640, rd: 70, date: 1000 } }, chess_blitz: { last: { rating: 300, rd: 50, date: 2000 } } }), { r: 640, rd: 70, at: 1000000 });
  assert.ok(anchorFrom({ chess_blitz: { last: { rating: 500, rd: 50, date: 2000 } } }).r === 815);
  assert.equal(anchorFrom({}), null);
  assert.equal(anchorFrom({ chess_rapid: {} }), null);
});

test('the month compares with 30 days ago, and a wrong clock breaks nothing', () => {
  const t = track([...many(6, { date: '2026-11-10', result: '0-1' }), ...many(6)], null, NOW);
  assert.ok(t.month > 0);
  assert.equal(track(many(6), null, NOW).month, null);
  assert.equal(track(many(6, { date: '2030-01-01' }), null, NOW), null);
  assert.ok(Number.isFinite(track(many(6), null, NOW - 2 * DAY).r));
});

test('a game remembers the site it came from, and only chess.com\'s counts', () => {
  const pgn = site => `[Site "${site}"]\n[White "me"]\n[Black "x"]\n[WhiteElo "600"]\n[BlackElo "650"]\n[Result "1-0"]\n[Date "2026.12.30"]\n[TimeControl "600"]\n\n1. e4 e5 2. Nf3 Nc6 1-0`;
  assert.ok(evidence(readGame(pgn('Chess.com'), 'me')));
  assert.equal(evidence(readGame(pgn('https://lichess.org/abcd1234'), 'me')), null);
});

test('a move says its grade in words that fit the sentence', () => {
  assert.ok(Object.values(GRADES).every(g => g.name && /^#[0-9a-f]{6}$/.test(g.color)));
  assert.equal(new Set(Object.values(GRADES).map(g => g.code)).size, 11);
});
