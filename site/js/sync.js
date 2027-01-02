import { arrange } from './store.js';
import { mergeLearn } from './learn.js';

const BASE = 'https://sync.caedvx.com/lvdvs/v1/', STATE = 'lvdvs-sync', BASE_KEY = 'lvdvs-sync-base';
const SIGNS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ', MAX = 1_900_000, TRIES = 5;
const SETTINGS = ['player', 'elo', 'color', 'stop', 'live', 'habit', 'look'];
const bytes = s => new TextEncoder().encode(s);
const isObj = x => !!x && typeof x === 'object' && !Array.isArray(x);
const fail = code => Object.assign(new Error(code), { code });

/* Code and keys */

export const newCode = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), b => SIGNS[b & 31]).join('');
export const show = code => code.match(/.{4}/g).join('-');
export function normal(text) {
  const s = String(text).toUpperCase().replace(/[\s\-‐-―]/g, '').replace(/[IL]/g, '1').replace(/O/g, '0');
  return s.length === 16 && [...s].every(c => SIGNS.includes(c)) ? s : null;
}

export async function keys(code) {
  const master = await crypto.subtle.importKey('raw', bytes(code), 'HKDF', false, ['deriveBits', 'deriveKey']);
  const how = info => ({ name: 'HKDF', hash: 'SHA-256', salt: bytes('lvdvs-sync-1'), info: bytes(info) });
  const [id, key] = await Promise.all([
    crypto.subtle.deriveBits(how('id'), master, 256),
    crypto.subtle.deriveKey(how('key'), master, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']),
  ]);
  return { id: Array.from(new Uint8Array(id), b => b.toString(16).padStart(2, '0')).join(''), key };
}

/* Body: 1, 12 random bytes, then the encrypted gzip of the JSON */

const pipe = (data, through) => new Response(new Blob([data]).stream().pipeThrough(through)).arrayBuffer();

export async function seal(key, json) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, await pipe(json, new CompressionStream('gzip')));
  const out = new Uint8Array(13 + data.byteLength);
  out[0] = 1;
  out.set(iv, 1);
  out.set(new Uint8Array(data), 13);
  return out;
}

export async function open(key, body) {
  const b = new Uint8Array(body);
  if (b.length && b[0] > 1) throw fail('newer');
  try {
    const zip = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.slice(1, 13) }, key, b.slice(13));
    const { app, v, data } = JSON.parse(await new Response(await pipe(zip, new DecompressionStream('gzip'))).text());
    if (app !== 'lvdvs') throw 0;
    if (v > 1) throw fail('newer');
    if (v !== 1 || !isObj(data) || ['games', 'drills'].some(k => !Array.isArray(data[k])) || ['progress', 'notes', 'settings'].some(k => !isObj(data[k]))) throw 0;
    return data;
  } catch (e) { throw e.code === 'newer' ? e : fail('broken'); }
}

/* What is shared, and how two copies become one. The order of the copies never matters, so all devices agree. */

export const pack = s => ({ games: s.games, drills: s.drills, progress: s.progress, notes: s.notes, costs: s.costs ?? {}, learn: s.learn ?? {}, set: s.set ?? 0, settings: Object.fromEntries(SETTINGS.map(k => [k, s[k]])) });

const sorted = x => (Array.isArray(x) ? x.map(sorted) : isObj(x) ? Object.fromEntries(Object.keys(x).sort().map(k => [k, sorted(x[k])])) : x);
const text = x => JSON.stringify(sorted(x));
// The copy with the higher score; between equals, always the same one.
const best = (a, b, score) => (a === undefined ? b : b === undefined ? a : (score(a) - score(b) || (text(a) > text(b) ? 1 : -1)) > 0 ? a : b);

function join(a, b, pick) {
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = Object.hasOwn(a, k) ? pick(a[k], v) : v;
  return out;
}
function list(a, b, score) {
  const by = x => Object.fromEntries(x.map(r => [r.id, r]));
  return Object.values(join(by(a), by(b), (x, y) => best(x, y, score)));
}
function note(a, b) {
  const [old, fresh] = best(a, b, n => n.at ?? 0) === a ? [b, a] : [a, b];
  return { ...old, ...fresh, moves: { ...old.moves, ...fresh.moves } };
}

export function combine(a, b) {
  const { set, settings } = best({ set: a.set, settings: a.settings }, { set: b.set, settings: b.settings }, x => x.set);
  return arrange({
    games: list(a.games, b.games, g => (g.grades ? 1e15 : 0) + (g.added ?? 0)),
    drills: list(a.drills, b.drills, () => 0),
    progress: join(a.progress, b.progress, (x, y) => best(x, y, p => p.seen * 1e14 + p.due)),
    notes: join(a.notes, b.notes, note),
    // One run lives on one device and only grows. Copies from before costs were counted have none.
    costs: join(a.costs ?? {}, b.costs ?? {}, (x, y) => best(x, y, c => c.usd)),
    // Copies from before the lessons have none.
    learn: join(a.learn ?? {}, b.learn ?? {}, mergeLearn),
    set, settings,
  });
}

export const print = d => text({ ...d, games: d.games.map(text).sort(), drills: d.drills.map(text).sort() });

/* Client. read gives the current data, write saves a merged one and says if it fitted. */

export function client({ read, write }) {
  let seen = null, running = null, dirty = false, error = null;
  const load = () => { try { const s = JSON.parse(localStorage.getItem(STATE)); return s && normal(s.code) === s.code ? s : null; } catch { return null; } };
  const store = s => { try { s ? localStorage.setItem(STATE, JSON.stringify(s)) : localStorage.removeItem(STATE); } catch { throw fail('full'); } };
  const base = () => (localStorage.getItem(BASE_KEY) || BASE).replace(/\/*$/, '/');

  async function send(id, method, headers = {}, body) {
    let res;
    try {
      res = await fetch(base() + id, { method, headers, body, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(15000), keepalive: !!body && body.length < 6e4 });
    } catch { throw fail('offline'); }
    if (res.status === 429) throw fail('busy');
    if (res.status === 413) throw fail('big');
    if (![200, 204, 304, 404, 412].includes(res.status)) throw fail('offline');
    return res;
  }

  async function get({ id, key }) {
    const have = seen?.id === id ? seen : null;
    const res = await send(id, 'GET', have ? { 'If-None-Match': have.etag } : {});
    const time = Number(res.headers.get('server-time')) || Date.now();
    if (res.status === 304 && have) return { ...have, time };
    if (res.status === 404) { seen = null; return { time }; }
    const etag = res.headers.get('etag');
    if (res.status !== 200 || !etag) throw fail('offline');
    const body = await res.arrayBuffer().catch(() => { throw fail('offline'); });
    seen = { id, etag, data: await open(key, body) };
    return { ...seen, time };
  }

  async function once(code, wanted, fresh) {
    const k = await keys(code);
    let changed = false;
    for (let i = 0; i < TRIES; i++) {
      if (i) await new Promise(r => setTimeout(r, 100 + Math.random() * 400 * i));
      const there = await get(k);
      if (fresh && !there.data) throw fail('missing');
      if (!wanted()) return changed;
      const local = read();
      // A device that joins takes the settings it finds, and a clock that runs ahead cannot win forever.
      const mine = { ...local, set: fresh && !changed ? -1 : Math.min(local.set, there.time) };
      const next = arrange(there.data ? combine(mine, there.data) : mine), now = print(next);
      if (now !== print(local)) {
        if (!write(next)) throw fail('full');
        changed = true;
      }
      dirty = false;
      if (there.data && now === print(there.data)) return changed;
      try {
        const body = await seal(k.key, JSON.stringify({ app: 'lvdvs', v: 1, data: next }));
        if (body.length > MAX) throw fail('big');
        if (!wanted()) return changed;
        const res = await send(k.id, 'PUT', { 'Content-Type': 'application/octet-stream', ...(there.etag ? { 'If-Match': there.etag } : { 'If-None-Match': '*' }) }, body);
        if (res.status === 200) {
          const etag = res.headers.get('etag');
          seen = etag ? { id: k.id, etag, data: JSON.parse(JSON.stringify(next)) } : null;
          return changed;
        }
        if (res.status !== 412) throw fail('offline');
      } catch (e) { dirty = true; throw e; }
      dirty = true;
    }
    throw fail('busy');
  }

  // One at a time. Resolves to whether the local data changed; a failure is kept in `error`.
  async function run(code, wanted, fresh = false) {
    while (running) await running.catch(() => {});
    const job = running = once(code, wanted, fresh);
    try {
      const changed = await job;
      if (wanted()) store({ code, last: Date.now() });
      error = null;
      return changed;
    } catch (e) {
      error = e.code || 'broken';
      throw e.code ? e : fail(error);
    } finally { running = null; }
  }

  return {
    state: load,
    get error() { return error; },
    get dirty() { return dirty; },
    get busy() { return !!running; },
    touch() { dirty = true; },
    async now() { const s = load(); return s ? run(s.code, () => load()?.code === s.code) : false; },
    async create() { await run(newCode(), () => true); },
    join: code => run(code, () => true, true),
    off() { store(null); seen = error = null; },
    async remove() {
      const s = load();
      if (!s) return;
      store(null);
      while (running) await running.catch(() => {});
      try { await send((await keys(s.code)).id, 'DELETE'); } catch (e) { store(s); throw e; }
      seen = error = null;
    },
  };
}
