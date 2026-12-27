import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Chess } from '../extension/vendor/chess.js';
import { fromCallback, fromPage, getGame, reviewUrl } from '../extension/src/chesscom.js';
import { playMoves } from '../extension/src/tcn.js';
import { cleanApp } from '../extension/src/settings.js';
import { readLink, readPgn } from '../site/js/intake.js';
import { spent } from '../site/js/study.js';
import { browserKind, newer } from '../site/js/get-extension.js';
import '../extension/src/match.js';

const { reviewLink, pageGame, isBotPage } = globalThis.lvdvsMatch;
const games = JSON.parse(readFileSync(new URL('./fixtures/games.json', import.meta.url)));
const by = name => games.find(g => g.name === name);
const official = g => { const c = new Chess(); c.loadPgn(g.api.pgn); return c.history({ verbose: true }); };
const moves = pgn => { const c = new Chess(); c.loadPgn(pgn); return c.history(); };

test('fixtures really contain every special move', () => {
  assert.ok(official(by('ep-live')).some(m => m.isEnPassant()) && official(by('ep-daily')).some(m => m.isEnPassant()));
  assert.ok(official(by('under-daily')).some(m => 'nbr'.includes(m.promotion ?? '-')));
  assert.ok(official(by('q-live')).some(m => m.promotion === 'q') && official(by('q-daily')).some(m => m.promotion === 'q'));
  assert.ok(official(by('castle-rook-daily')).some(m => m.san.startsWith('O-O')) && official(by('ep-live')).some(m => m.san.startsWith('O-O')));
});

for (const g of games) test(`${g.name}: decoded game equals the official PGN`, () => {
  const { pgn } = fromCallback(g.callback, g);
  const truth = official(g).map(m => m.san);
  assert.deepEqual(moves(pgn), truth);
  const c = new Chess();
  playMoves(c, g.api.tcn);
  assert.deepEqual(c.history(), truth);
  const mine = readPgn(pgn).game, theirs = readPgn(g.api.pgn).game;
  for (const k of ['white', 'black', 'whiteElo', 'blackElo', 'result', 'timeControl', 'date', 'id']) assert.equal(mine[k], theirs[k], k);
  if (g.kind === 'live') assert.deepEqual(mine.clocks, theirs.clocks);
});

test('side comes from the player name, else LVDVS decides by its own', () => {
  const g = by('black-live');
  assert.equal(fromCallback(g.callback, { ...g, me: 'blackplayer' }).side, 'b');
  assert.equal(fromCallback(g.callback, { ...g, me: 'someone' }).side, null);
  const { hash } = new URL(reviewUrl('https://x.test', fromCallback(g.callback, g)));
  assert.equal(readLink(hash, 'blackplayer').game.me, 'b');
  assert.equal(readLink(hash, '').game.me, 'w');
});

const reply = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
const archive = g => async url => {
  if (url.includes('/callback/')) return reply({}, 500);
  if (url.endsWith('/archives')) return reply({ archives: ['https://api.chess.com/pub/player/x/games/2026/11', 'https://api.chess.com/pub/player/x/games/2026/12'] });
  return reply({ games: url.endsWith('/12') ? [{ ...g.api, white: { username: 'WhitePlayer' }, black: { username: 'BlackPlayer' } }] : [] });
};

test('falls back to the public archive', async () => {
  const g = by('resigned-live');
  const r = await getGame(archive(g), g, { me: 'BlackPlayer' });
  assert.equal(r.source, 'archive');
  assert.equal(r.side, 'b');
  assert.deepEqual(moves(r.pgn), official(g).map(m => m.san));
});

test('fails cleanly when both sources fail or have no such game', async () => {
  const g = by('resigned-live');
  await assert.rejects(getGame(async () => reply({}, 500), g, { me: 'x' }));
  await assert.rejects(getGame(archive(g), { kind: 'live', id: '42' }, { me: 'x' }), /not in the public archive/);
  await assert.rejects(getGame(async () => assert.fail('no request allowed'), { kind: 'live', id: '../../x' }), /Not a game/);
});

test('a game in progress is dropped with no second request', async () => {
  const g = structuredClone(by('resigned-live'));
  g.callback.game.isFinished = false;
  Object.defineProperty(g.callback.game, 'moveList', { get() { assert.fail('moves were read'); } });
  let calls = 0;
  await assert.rejects(getGame(async () => { calls++; return reply(g.callback); }, g, { me: 'x' }), /not finished/);
  assert.equal(calls, 1);
});

test('variants and damaged move lists are refused', () => {
  const g = structuredClone(by('resigned-live'));
  g.callback.game.type = 'chess960';
  assert.throws(() => fromCallback(g.callback, g), /Unsupported/);
  g.callback.game.type = 'chess';
  g.callback.game.moveList = 'mCmC';
  assert.throws(() => fromCallback(g.callback, g));
});

test('review links and game pages', () => {
  const uuid = 'dff65021-0166-11f2-924d-f9fbe301000f';
  assert.deepEqual(reviewLink('https://www.chess.com/analysis/game/live/12?tab=review'), { kind: 'live', id: '12' });
  assert.deepEqual(reviewLink('/analysis/game/daily/12'), { kind: 'daily', id: '12' });
  assert.deepEqual(reviewLink(`/sv/analysis/game/live/${uuid}/review`), { kind: 'live', id: uuid });
  for (const no of ['/analysis/game/live/12?tab=analysis', '/analysis/game/live/12/analysis', '/analysis', '/game/live/12', 'https://evil.com/analysis/game/live/12']) assert.equal(reviewLink(no), null, no);
  assert.deepEqual(pageGame('/game/live/12?move=3'), { kind: 'live', id: '12' });
  assert.deepEqual(pageGame('/live/game/12'), { kind: 'live', id: '12' });
  assert.deepEqual(pageGame('/game/12'), { kind: null, id: '12' });
  assert.equal(pageGame('/play/online/new'), null);
});

test('the link survives encoding and keeps clocks, ratings and side', () => {
  const g = by('resigned-live');
  const found = fromCallback(g.callback, { ...g, me: 'BlackPlayer' });
  const { game } = readLink(new URL(reviewUrl('https://x.test', found)).hash);
  assert.equal(game.me, 'b');
  assert.deepEqual([game.whiteElo, game.blackElo, game.timeControl], [489, 540, '600']);
  assert.equal(game.clocks.length, game.moves.length);
  assert.equal(spent(game, 0), 2);
});

test('untrusted games: clear errors, no crash', () => {
  assert.equal(readLink('#other=1'), null);
  for (const [hash, want] of [['#pgn=', /no game/], ['#pgn=hello', /./], ['#pgn=%E0%A4%A', /./], [`#pgn=${encodeURIComponent('1. e4 e5 2. Ke3')}`, /./], [`#pgn=${'a'.repeat(700000)}`, /too long/],
    [`#pgn=${encodeURIComponent('[Event "a"]\n\n1. e4 *\n\n[Event "b"]\n\n1. d4 *')}`, /more than one/], [`#pgn=${encodeURIComponent('[Variant "Crazyhouse"]\n\n1. e4 *')}`, /standard chess/]]) {
    const r = readLink(hash);
    assert.match(r.error ?? 'MISSING ERROR FOR ' + hash.slice(0, 40), want);
    assert.ok(!/MISSING/.test(r.error ?? 'MISSING'), hash.slice(0, 60));
  }
  const { game } = readPgn(`[White "${'x'.repeat(500)}"]\n[Black "a\u202eb"]\n[WhiteElo "<b>"]\n\n1. e4 e5 *`);
  assert.equal(game.white.length, 60);
  assert.equal(game.black, 'ab');
  assert.equal(game.whiteElo, null);
});

test('app address accepts https and this computer only', () => {
  assert.equal(cleanApp('https://lvdvs.caedvx.com/review'), 'https://lvdvs.caedvx.com');
  assert.equal(cleanApp('http://127.0.0.1:8471/'), 'http://127.0.0.1:8471');
  for (const no of ['http://example.com', 'javascript:alert(1)', 'nope']) assert.equal(cleanApp(no), null);
});

test('bot games are read from the board', () => {
  const pgn = result => `[Event "Play vs Bot"]\n[Site "Chess.com"]\n[Date "2026.12.27"]\n[White "null"]\n[Black "Grook"]\n[Result "${result}"]\n[BlackElo "300"]\n[WhiteElo "null"]\n\n1. f3 e5 {HELLO, FRIEND?!...Maybe.} 2. g4 Qh4# {"Ready"?} ${result}`;
  const found = fromPage({ pgn: pgn('0-1'), side: 'w' });
  const { game } = readLink(new URL(reviewUrl('https://x.test', found)).hash);
  assert.deepEqual([game.white, game.black, game.blackElo, game.whiteElo, game.result, game.me, game.moves.length], ['Guest', 'Grook', 300, null, '0-1', 'w', 4]);
  assert.throws(() => fromPage({ pgn: pgn('*') }), /not finished/);
  for (const bad of [undefined, 'hello', '1. e4 Ke2 1-0', 'x'.repeat(300_000)]) assert.throws(() => fromPage({ pgn: bad }));
  assert.ok(['/play/computer', '/game/computer/12', '/analysis/game/computer/12?tab=review', '/play/computer/grook'].every(isBotPage));
  assert.ok(!isBotPage('/game/live/12'));
});

test('the site knows which browser it is in and what is newer', () => {
  assert.equal(browserKind('Mozilla/5.0 (X11; Linux x86_64; rv:148.0) Gecko/20100101 Firefox/148.0'), 'firefox');
  assert.equal(browserKind('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36'), 'chromium');
  assert.equal(browserKind('Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 Chrome/143.0.0.0 Mobile Safari/537.36'), null);
  assert.equal(browserKind('Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 Version/19.0 Safari/605.1.15'), null);
  assert.ok(newer('0.10.0', '0.9.1') && newer('1.0', '0.9.9') && !newer('0.4.0', '0.4.0') && !newer('0.3.9', '0.4.0'));
});
