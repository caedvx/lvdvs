import { CHUNK, MODELS, request } from '../../site/js/prompt.js';

// The AI reviews the site pays for: a few a month for each visitor, and a cap a day for everyone together.
export const EACH = 3, DAILY = 50;
const BYTES = 90000;
const TEXT = ['no', 'played_by', 'move', 'verdict', 'does', 'your_win_chance_after', 'material', 'threat_if_ignored', 'expected_next', 'better', 'cause', 'repeated_habit', 'your_pieces_in_danger_after', 'their_pieces_in_danger_after'];
const LISTS = ['now_attacks', 'now_guards'];

const answer = (status, body) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
const day = now => now.toISOString().slice(0, 10);
const nextMonth = now => Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1);

// One line per household and month. The address itself is never stored.
export async function visitor(ip, secret, now) {
  const [head, tail = ''] = ip.split('::');
  const left = head.split(':'), right = tail ? tail.split(':') : [];
  const net = ip.includes(':') ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right].slice(0, 4).map(x => x.replace(/^0+(?=.)/, '')).join(':') : ip;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sum = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`lvdvs ${day(now).slice(0, 7)} ${net}`)));
  return [...sum.slice(0, 16)].map(b => b.toString(16).padStart(2, '0')).join('');
}

// Only the facts the app makes get through, so this cannot be used as a general chatbot.
export function clean(facts) {
  if (!Array.isArray(facts) || !facts.length || facts.length > CHUNK) return null;
  const out = [];
  for (const f of facts) {
    if (!f || !Number.isInteger(f.n) || f.n < 1 || f.n > 1000) return null;
    const row = { n: f.n };
    for (const k of TEXT) if (f[k] != null) { if (typeof f[k] !== 'string' || f[k].length > 900) return null; row[k] = f[k]; }
    for (const k of LISTS) if (f[k] != null) { if (!Array.isArray(f[k]) || f[k].length > 16 || f[k].some(x => typeof x !== 'string' || x.length > 90)) return null; row[k] = f[k]; }
    if (!row.move || !row.does) return null;
    out.push(row);
  }
  return out;
}

const count = async (db, k) => (await db.prepare('SELECT n FROM uses WHERE k = ?').bind(k).first())?.n ?? 0;
const take = (db, k, most, until) => db.prepare('INSERT INTO uses (k, n, until) VALUES (?1, 1, ?3) ON CONFLICT (k) DO UPDATE SET n = n + 1 WHERE n < ?2 RETURNING n').bind(k, most, until).first();
const giveBack = (db, k) => db.prepare('UPDATE uses SET n = n - 1 WHERE k = ? AND n > 0').bind(k).run();

export async function onRequestGet({ request: req, env }) {
  if (!env.DB || !env.OPENROUTER_KEY) return answer(200, { left: null });
  const now = new Date();
  const [used, today] = await Promise.all([count(env.DB, await visitor(req.headers.get('CF-Connecting-IP') ?? '', env.OPENROUTER_KEY, now)), count(env.DB, day(now))]);
  return answer(200, { left: today >= DAILY && used < EACH ? null : Math.max(0, EACH - used) });
}

export async function onRequestPost({ request: req, env }) {
  if (!env.DB || !env.OPENROUTER_KEY) return answer(503, { error: 'The free AI reviews are not available right now.' });
  if (req.headers.get('Origin') !== new URL(req.url).origin) return answer(403, { error: 'This only answers the LVDVS site.' });
  const text = Number(req.headers.get('Content-Length')) > BYTES ? '' : await req.text();
  let facts = null;
  try { facts = text.length > BYTES ? null : clean(JSON.parse(text)); } catch { /* not JSON */ }
  if (!facts) return answer(400, { error: 'That review could not be read.' });

  const now = new Date(), db = env.DB;
  const who = await visitor(req.headers.get('CF-Connecting-IP') ?? '', env.OPENROUTER_KEY, now);
  await db.prepare('DELETE FROM uses WHERE until < ?').bind(+now).run();
  if (!(await take(db, who, EACH, nextMonth(now)))) return answer(429, { error: 'Your free AI reviews are used up this month.' });
  if (!(await take(db, day(now), DAILY, +now + 2 * 86400000))) {
    await giveBack(db, who);
    return answer(429, { error: 'Today\'s free AI reviews are all taken. Try again tomorrow.' });
  }

  let spent = false;
  for (const model of MODELS.filter(m => m.paid)) {
    try {
      const r = await fetch('https://openrouter.ai/api/v1/chat/completions', { method: 'POST', signal: AbortSignal.timeout(model.wait),
        headers: { Authorization: `Bearer ${env.OPENROUTER_KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify(request(model, facts)) });
      const body = await r.json();
      spent ||= body.usage?.cost > 0;
      const said = body.choices?.[0]?.message?.content;
      if (r.ok && typeof said === 'string' && said.includes('"moves"')) return answer(200, { text: said, by: model.name });
    } catch { spent = true; }
  }
  await giveBack(db, who);
  if (!spent) await giveBack(db, day(now));
  return answer(502, { error: 'The AI did not answer. This review was not counted, try again in a minute.' });
}
