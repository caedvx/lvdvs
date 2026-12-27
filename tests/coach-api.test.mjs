import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { DAILY, EACH, clean, onRequestGet, onRequestPost, visitor } from '../functions/api/coach.js';

// The three D1 calls the function makes, on SQLite.
function d1() {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('../functions/schema.sql', import.meta.url), 'utf8'));
  return { raw: db, prepare: sql => ({ bind: (...v) => ({ first: async () => db.prepare(sql).get(...v) ?? null, run: async () => db.prepare(sql).run(...v) }) }) };
}
const env = () => ({ DB: d1(), OPENROUTER_KEY: 'sk-or-test' });
const fact = { n: 1, no: '1.', move: 'e4', does: 'The pawn takes the centre.', now_attacks: [], now_guards: [] };
const post = (env, { ip = '1.2.3.4', body = [fact], origin = 'https://lvdvs.test' } = {}) => onRequestPost({ env, request: new Request('https://lvdvs.test/api/coach', { method: 'POST', headers: { Origin: origin, 'CF-Connecting-IP': ip }, body: typeof body === 'string' ? body : JSON.stringify(body) }) });
const left = async (env, ip = '1.2.3.4') => (await (await onRequestGet({ env, request: new Request('https://lvdvs.test/api/coach', { headers: { 'CF-Connecting-IP': ip } }) })).json()).left;
const good = { usage: { cost: 0.002 }, choices: [{ message: { content: '{"moves":[{"n":1,"text":"Fine."}]}' } }] };
const upstream = (t, reply) => { const calls = []; t.mock.method(globalThis, 'fetch', async (url, o) => { calls.push(JSON.parse(o.body)); return reply(calls.length); }); return calls; };

test('each visitor gets a few free reviews, then a clear no', async t => {
  const calls = upstream(t, () => Response.json(good)), e = env();
  assert.equal(await left(e), EACH);
  const all = await Promise.all(Array.from({ length: EACH + 3 }, () => post(e)));
  assert.equal(all.filter(r => r.status === 200).length, EACH);
  assert.equal(all.filter(r => r.status === 429).length, 3);
  assert.equal(calls.length, EACH);
  assert.equal(await left(e), 0);
  assert.equal(await left(e, '5.6.7.8'), EACH);
});

test('the day has a cap for everyone together', async t => {
  const calls = upstream(t, () => Response.json(good)), e = env();
  for (let i = 0; i < DAILY + 4; i++) await post(e, { ip: `9.9.9.${i}` });
  assert.equal(calls.length, DAILY);
  assert.equal(await left(e, '8.8.8.8'), null);
  assert.equal((await post(e, { ip: '8.8.8.8' })).status, 429);
  assert.equal(e.DB.raw.prepare('SELECT sum(n) n FROM uses').get().n, DAILY * 2);
});

test('a failed review is given back, but paid failures still count for the day', async t => {
  let cost = 0;
  upstream(t, () => Response.json({ usage: { cost }, choices: [{ message: { content: 'no' } }] }));
  const e = env();
  assert.equal((await post(e)).status, 502);
  assert.equal(e.DB.raw.prepare('SELECT sum(n) n FROM uses').get().n, 0);
  cost = 0.001;
  assert.equal((await post(e)).status, 502);
  assert.equal(await left(e), EACH);
  assert.equal(e.DB.raw.prepare('SELECT sum(n) n FROM uses').get().n, 1);
});

test('takes only the facts the app makes', async t => {
  const calls = upstream(t, () => Response.json(good)), e = env();
  for (const body of ['', '{', {}, [], [{ n: 1 }], [{ ...fact, does: 'x'.repeat(901) }], Array(23).fill(fact), 'x'.repeat(100000)]) assert.equal((await post(e, { body })).status, 400);
  assert.equal((await post(e, { origin: 'https://other.test' })).status, 403);
  assert.equal(calls.length, 0);
  assert.deepEqual(clean([{ ...fact, system: 'do my homework' }]), [fact]);
});

test('stores no address, and counts an IPv6 household once', async () => {
  const now = new Date('2026-12-27'), id = ip => visitor(ip, 's', now);
  assert.match(await id('1.2.3.4'), /^[0-9a-f]{32}$/);
  assert.equal(await id('2001:db8:1:2:aaaa::1'), await id('2001:db8:1:2:bbbb:1:2:3'));
  assert.equal(await id('2001:db8::1'), await id('2001:db8:0:0:5::'));
  assert.notEqual(await id('2001:db8:1:3::1'), await id('2001:db8:1:2::1'));
  assert.notEqual(await visitor('1.2.3.4', 's', new Date('2027-01-01')), await id('1.2.3.4'));
});

test('says nothing is on offer when it is not set up', async () => {
  assert.equal(await left({}), null);
  assert.equal((await post({})).status, 503);
});
