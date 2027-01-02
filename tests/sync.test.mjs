import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import * as S from '../site/js/sync.js';
import { costOf, money, newRun, totals } from '../site/js/costs.js';
import { LEVELS, maiaRating } from '../site/js/maia.js';

const clone = x => JSON.parse(JSON.stringify(x));
const empty = () => ({ player: '', elo: 500, color: 'w', stop: true, live: 'grades', habit: '', look: '', progress: {}, games: [], drills: [], notes: {}, costs: {}, set: 0, key: 'sk-or-secret' });
const game = (id, date, more = {}) => ({ id, date, moves: ['e2e4'], drills: [], ...more });

const docs = new Map();
let calls = [], on = null, version = 100;
global.fetch = async (url, { method, headers, body }) => {
  const id = url.split('/').at(-1), reply = (status, h = {}, b = null) => new Response(b, { status, headers: { 'server-time': String(Date.now()), ...h } });
  calls.push(method);
  const forced = await on?.(method);
  if (forced) return reply(forced);
  const doc = docs.get(id);
  if (method === 'DELETE') { docs.delete(id); return reply(204); }
  if (method === 'GET') return !doc ? reply(404) : headers['If-None-Match'] === `"${doc.v}"` ? reply(304) : reply(200, { etag: `"${doc.v}"` }, doc.body);
  if (headers['If-None-Match'] === '*' ? doc : headers['If-Match'] !== `"${doc?.v}"`) return reply(412);
  docs.set(id, { v: ++version, body });
  return reply(200, { etag: `"${version}"` });
};

function device(store = empty()) {
  const saved = new Map(), d = { store, fits: true };
  const c = S.client({ read: () => S.pack(d.store), write: ({ settings, ...data }) => d.fits && !!Object.assign(d.store, clone(data), settings) });
  const storage = { getItem: k => saved.get(k) ?? null, setItem: (k, v) => saved.set(k, v), removeItem: k => saved.delete(k) };
  const as = f => (...a) => { global.localStorage = storage; return f(...a); };
  return Object.assign(d, { c, create: as(() => c.create()), join: as(x => c.join(x)), now: as(() => c.now()), off: as(() => c.off()), remove: as(() => c.remove()), state: as(() => c.state()) });
}
const print = d => S.print(S.pack(d.store));
beforeEach(() => { docs.clear(); calls = []; on = null; });

test('codes survive how people type them', () => {
  assert.equal(S.normal('abcd-efgh jkmn-pqrs'), 'ABCDEFGHJKMNPQRS');
  assert.equal(S.normal('oil0-0000-0000-0000'), '0110000000000000');
  assert.equal(S.normal('too short'), null);
  assert.ok(Array.from({ length: 100 }, S.newCode).every(c => S.normal(S.show(c)) === c));
});

test('two devices end up the same, then stay quiet', async () => {
  const a = device(), b = device();
  a.store.games = [game('a', '2026-12-01')]; a.store.notes = { a: { moves: { 0: 'Good.' }, by: 'GLM', at: 5 } };
  b.store.games = [game('b', '2026-12-02')]; b.store.progress = { x: { box: 1, seen: 2, clean: 1, due: 9 } };
  await a.create();
  assert.equal(await b.join(a.state().code), true);
  assert.equal(await a.now(), true);
  assert.equal(print(a), print(b));
  assert.deepEqual(a.store.games.map(g => g.id), ['b', 'a']);
  calls = [];
  assert.equal(await a.now(), false);
  assert.equal(await b.now(), false);
  assert.deepEqual(calls, ['GET', 'GET']);
});

test('the key is never sent', async () => {
  const a = device();
  assert.ok(!JSON.stringify(S.pack(a.store)).includes('sk-or'));
  await a.create();
  const { key } = await S.keys(a.state().code), [doc] = docs.values();
  assert.ok(!JSON.stringify(await S.open(key, doc.body)).includes('sk-or'));
});

test('a joining device takes the settings, later changes win', async () => {
  const a = device(), b = device();
  Object.assign(a.store, { player: 'someone', elo: 900, set: 50 });
  Object.assign(b.store, { player: 'other', elo: 400, set: 99 });
  await a.create(); await b.join(a.state().code);
  assert.equal(b.store.player, 'someone');
  assert.equal(b.store.elo, 900);
  Object.assign(b.store, { elo: 1000, set: Date.now() });
  await b.now(); await a.now();
  assert.equal(a.store.elo, 1000);
});

test('merging gives the same in either order', () => {
  const a = S.pack(empty()), b = S.pack(empty());
  Object.assign(a, { games: [game('g', '2026-12-01', { chance: [50, 40] })], progress: { d: { box: 0, seen: 3, clean: 1, due: 5 } }, notes: { g: { moves: { 0: 'old', 1: 'only here' }, at: 1 } } });
  Object.assign(b, { games: [game('g', '2026-12-01', { chance: [50, 41], grades: 'b' })], progress: { d: { box: 2, seen: 2, clean: 2, due: 9 } }, notes: { g: { moves: { 0: 'new' }, at: 2 } } });
  const m = S.combine(clone(a), clone(b));
  assert.equal(S.print(m), S.print(S.combine(clone(b), clone(a))));
  assert.equal(m.games[0].grades, 'b');
  assert.equal(m.progress.d.seen, 3);
  assert.deepEqual(m.notes.g.moves, { 0: 'new', 1: 'only here' });
});

test('more games than fit: every device keeps the same ones', async () => {
  const a = device(), b = device();
  const many = (p, n) => Array.from({ length: n }, (_, i) => game(`${p}${i}`, '2026-12-01', { added: i }));
  a.store.games = many('a', 200); b.store.games = many('b', 200);
  await a.create(); await b.join(a.state().code); await a.now();
  assert.equal(a.store.games.length, 300);
  assert.equal(print(a), print(b));
  calls = [];
  await b.now(); await a.now();
  assert.deepEqual(calls, ['GET', 'GET']);
});

test('someone else writes first: nothing lost', async () => {
  const a = device(), b = device();
  await a.create(); await b.join(a.state().code);
  a.store.games = [game('a', '2026-12-01')]; b.store.games = [game('b', '2026-12-02')];
  let once = true;
  on = async method => { if (method === 'PUT' && once) { once = false; const mine = global.localStorage; await b.now(); global.localStorage = mine; } };
  await a.now();
  on = null;
  await b.now();
  assert.equal(a.store.games.length, 2);
  assert.equal(print(a), print(b));
});

test('failures leave the data alone', async () => {
  const a = device(), b = device();
  b.store.games = [game('b', '2026-12-02')];
  await assert.rejects(b.join('0123456789ABCDEF'), { code: 'missing' });
  assert.equal(b.state(), null);
  assert.equal(docs.size, 0);
  await a.create();
  const { code } = a.state(), { id } = await S.keys(code);
  docs.set(id, { v: 1, body: new Uint8Array([1, 2, 3]) });
  await assert.rejects(b.join(code), { code: 'broken' });
  docs.set(id, { v: 2, body: new Uint8Array([2, 2, 3]) });
  await assert.rejects(b.join(code), { code: 'newer' });
  on = async () => 429;
  await assert.rejects(a.now(), { code: 'busy' });
  assert.deepEqual(b.store.games.map(g => g.id), ['b']);
});

test('removing deletes the copy, turning off keeps it', async () => {
  const a = device();
  await a.create();
  a.off();
  assert.equal(docs.size, 1);
  await a.create(); await a.remove();
  assert.equal(docs.size, 1);
  assert.equal(a.state(), null);
});

test('chess.com ratings map inside what Maia knows', () => {
  assert.ok(LEVELS.every(l => maiaRating(l) >= 600 && maiaRating(l) <= 2000));
  assert.ok(LEVELS.every((l, i) => !i || maiaRating(l) > maiaRating(LEVELS[i - 1])));
});

test('costs of all devices add up, and a run counts once', async () => {
  const a = device(), b = device();
  a.store.costs = { one: { at: 1, game: 'g', usd: 0.002 } };
  b.store.costs = { two: { at: 2, game: 'g', usd: 0.001 } };
  await a.create(); await b.join(a.state().code);
  b.store.costs.two.usd = 0.003;
  await b.now(); await a.now();
  assert.equal(print(a), print(b));
  assert.ok(Math.abs(costOf(a.store.costs, 'g') - 0.005) < 1e-9);
  const old = S.pack(empty()); delete old.costs;
  assert.deepEqual(Object.keys(S.combine(S.pack(a.store), old).costs).sort(), ['one', 'two']);
});

test('totals by day, week and month', () => {
  const now = new Date(2026, 11, 16, 12), at = (m, d) => new Date(2026, m, d, 9).getTime();
  const t = totals({ a: { at: at(11, 16), game: 'x', usd: 1 }, b: { at: at(11, 14), game: 'x', usd: 2 }, c: { at: at(11, 13), game: 'y', usd: 4 }, d: { at: at(10, 30), game: null, usd: 8 } }, now);
  assert.deepEqual([t.day, t.week, t.month, t.all, t.games], [1, 3, 7, 15, 2]);
  assert.deepEqual([0, 0.00005, 0.0021, 0.034, 1.5].map(money), ['$0', 'under $0.0001', '$0.0021', '$0.034', '$1.50']);
  const costs = {}, run = newRun(() => costs, 'g');
  run.add(0); assert.deepEqual(costs, {});
  run.add(0.001); run.add(0.002);
  assert.ok(Object.keys(costs).length === 1 && Math.abs(costOf(costs, 'g') - 0.003) < 1e-9);
});

test('lessons done on two devices add up, and a copy from before the lessons erases none', async () => {
  const a = device(), b = device();
  a.store.learn = { free: { done: 5, first: 7, of: 7 } }; b.store.learn = { trap: { done: 6, first: 3, of: 7, played: true } };
  await a.create(); await b.join(a.state().code); await a.now();
  assert.deepEqual(Object.keys(a.store.learn).sort(), ['free', 'trap']);
  assert.equal(print(a), print(b));
  const old = S.pack(empty()); delete old.learn;
  assert.deepEqual(S.combine(S.pack(a.store), old).learn, a.store.learn);
});
