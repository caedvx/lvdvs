import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { Chess } from '../site/vendor/chess.js';
import { hash, onRequestGet, onRequestPost } from '../functions/api/live.js';
import { castling, meant, readTalk } from '../site/js/teach.js';

const BUDGET = 0.05;
const CODE = 'a-good-member-code-1234';
async function env({ until = Date.now() + 1e9, month = '', spent = 0 } = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('../functions/schema.sql', import.meta.url), 'utf8'));
  db.prepare('INSERT INTO members VALUES (?, ?, ?, ?, ?)').run(await hash(CODE), until, month, spent, BUDGET);
  return { OPENROUTER_KEY: 'k', spent: () => db.prepare('SELECT spent FROM members').get().spent, DB: { prepare: sql => ({ bind: (...v) => ({ first: async () => db.prepare(sql).get(...v) ?? null }) }) } };
}
const call = (env, { code = CODE, body = { kind: 'ask', facts: { question: 'why?' }, chat: [] } } = {}) => onRequestPost({ env, request: new Request('https://x.test/api/live', { method: 'POST', headers: { Authorization: `Bearer ${code}` }, body: JSON.stringify(body) }) });
const check = (env, code) => onRequestGet({ env, request: new Request('https://x.test/api/live', { headers: code ? { Authorization: `Bearer ${code}` } : {} }) });
const reply = (cost, content = '{"answer":"Yes."}') => async () => Response.json({ usage: { cost }, choices: [{ message: { content } }] });
const now = new Date().toISOString().slice(0, 7);

test('only a member with a running code gets the coach', async t => {
  const f = t.mock.method(globalThis, 'fetch', reply(0.0001)), e = await env();
  assert.equal((await check(e)).status, 401);
  assert.equal((await check(e, 'some-other-code-1234567')).status, 401);
  assert.equal((await call(e, { code: 'some-other-code-1234567' })).status, 401);
  assert.equal((await call(await env({ until: 1 }))).status, 401);
  assert.equal(f.mock.callCount(), 0);
  assert.equal((await check(e, CODE)).status, 200);
  assert.equal((await call(e)).status, 200);
  assert.ok(Math.abs(e.spent() - 0.0001) < 1e-9);
});

test('the budget holds, also with many calls at once, and starts again each month', async t => {
  const f = t.mock.method(globalThis, 'fetch', reply(0.002)), e = await env({ month: now, spent: BUDGET - 0.005 });
  const all = await Promise.all(Array.from({ length: 10 }, () => call(e)));
  assert.equal(all.filter(r => r.status === 200).length, 2);
  assert.equal(f.mock.callCount(), 2);
  assert.ok(e.spent() <= BUDGET);
  assert.equal((await (await check(e, CODE)).json()).games, 0);
  assert.equal((await (await check(await env(), CODE)).json()).games, 7);
  assert.equal((await call(await env({ month: '2020-01', spent: BUDGET }))).status, 200);
});

test('turns away what the app would not send', async t => {
  const f = t.mock.method(globalThis, 'fetch', reply(0)), e = await env();
  for (const body of [null, {}, { kind: 'poem', facts: {} }, { kind: 'ask', facts: [] }, { kind: 'ask', facts: {}, chat: Array(9).fill({ text: 'a' }) }, { kind: 'ask', facts: {}, chat: [{ text: 5 }] }, { kind: 'ask', facts: { a: 'x'.repeat(30000) } }]) assert.equal((await call(e, { body })).status, 400);
  assert.equal(f.mock.callCount(), 0);
});

test('finds the moves a question is about', () => {
  const fen = 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 0 1';
  assert.deepEqual(meant(fen, 'can I castle?'), ['e1g1']);
  assert.deepEqual(meant(fen, 'is Ng5 any good?'), ['f3g5']);
  assert.deepEqual(meant(fen, 'can my knight take the pawn on e5?'), ['f3e5']);
  assert.ok(meant(fen, 'can I just take something?').includes('c4f7'));
  assert.deepEqual(meant(fen, 'what is the plan?'), []);
  assert.match(castling(fen, 'w'), /king side: possible now\. queen side: in the way: knight on b1, bishop on c1, queen on d1/);
  assert.equal(castling('4k3/8/8/8/8/8/8/R4RK1 w - - 0 1', 'w'), 'already done');
});

test('a turn does not give the move away, and nothing invented gets through', () => {
  const chess = new Chess(), fens = [chess.fen()], sans = [];
  for (const m of ['e4', 'e5']) { sans.push(chess.move(m).san); fens.push(chess.fen()); }
  const g = { me: 'w', chess, fens, sans, ucis: ['e2e4', 'e7e5'] };
  const facts = { strong_moves: ['you Nf3: The knight comes out.'], their_last_move: { move: 'e5' }, your_last_move: { move: 'e4' }, their_threat_now: 'nothing serious' };
  const say = now => readTalk('turn', JSON.stringify({ last: 'Your pawn took the centre.', now }), facts, g);
  assert.equal(say('Play Nf3 at once. Which knight could attack that pawn?').now, 'Which knight could attack that pawn?');
  assert.equal(say('Their queen on h4 is loose. Which knight could come out?').now, 'Which knight could come out?');
  assert.equal(say('Nf3 is the move here.'), null);
  assert.equal(readTalk('turn', 'sorry', facts, g), null);
  assert.equal(readTalk('ask', 'Your pawn on e4 is fine there.', facts, g).answer, 'Your pawn on e4 is fine there.');
  assert.equal(readTalk('ask', '{"answer":"Not yet."}', facts, g).answer, 'Not yet.');
});
