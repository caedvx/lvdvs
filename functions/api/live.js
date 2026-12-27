import { MODELS, teachRequest } from '../../site/js/prompt.js';

// The talk of a coached game, for members only. A member is a hashed code with an end date and a monthly budget.
const GAME = 0.007;
const HOLD = 0.002, BYTES = 24000;
const answer = (status, body) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
const month = now => now.toISOString().slice(0, 7);

export async function hash(code) {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`lvdvs member ${code}`)))].map(b => b.toString(16).padStart(2, '0')).join('');
}

async function find(req, env, now) {
  const code = req.headers.get('Authorization')?.match(/^Bearer ([\w-]{20,60})$/)?.[1];
  if (!code) return null;
  const k = await hash(code);
  const row = await env.DB.prepare('SELECT until, month, spent, budget FROM members WHERE k = ?').bind(k).first();
  return row && row.until > +now ? { k, budget: row.budget, spent: row.month === month(now) ? row.spent : 0 } : null;
}

export async function onRequestGet({ request: req, env }) {
  if (!env.DB || !env.OPENROUTER_KEY) return answer(503, { error: 'The coach is not available right now.' });
  const who = await find(req, env, new Date());
  return who ? answer(200, { games: who.budget - who.spent < HOLD ? 0 : Math.max(1, Math.floor((who.budget - who.spent) / GAME)) }) : answer(401, { error: 'That member code does not work.' });
}

function read(text) {
  try {
    const { kind, facts, chat = [] } = JSON.parse(text);
    if (!['turn', 'ask'].includes(kind) || !facts || typeof facts !== 'object' || Array.isArray(facts)) return null;
    if (!Array.isArray(chat) || chat.length > 8 || chat.some(m => typeof m?.text !== 'string' || m.text.length > 600)) return null;
    return { kind, facts, chat: chat.map(m => ({ you: !!m.you, text: m.text })) };
  } catch { return null; }
}

export async function onRequestPost({ request: req, env }) {
  if (!env.DB || !env.OPENROUTER_KEY) return answer(503, { error: 'The coach is not available right now.' });
  const now = new Date(), who = await find(req, env, now);
  if (!who) return answer(401, { error: 'That member code does not work.' });
  const text = Number(req.headers.get('Content-Length')) > BYTES ? '' : await req.text();
  const ask = text.length > BYTES ? null : read(text);
  if (!ask) return answer(400, { error: 'That could not be read.' });

  // Holds a little before the call, so many calls at once cannot run past the budget.
  const add = usd => env.DB.prepare('UPDATE members SET spent = (CASE WHEN month = ?2 THEN spent ELSE 0 END) + ?3, month = ?2 WHERE k = ?1 AND (CASE WHEN month = ?2 THEN spent ELSE 0 END) + ?3 <= budget RETURNING spent').bind(who.k, month(now), usd).first();
  if (!(await add(HOLD))) return answer(429, { error: 'Your coached games are used up. New ones come on the 1st.', used: true });
  let cost = 0, said = null;
  for (const model of MODELS.filter(m => m.paid)) {
    try {
      const r = await fetch('https://openrouter.ai/api/v1/chat/completions', { method: 'POST', signal: AbortSignal.timeout(11000),
        headers: { Authorization: `Bearer ${env.OPENROUTER_KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify(teachRequest(model, ask.kind, ask.facts, ask.chat)) });
      const body = await r.json();
      cost += Number(body.usage?.cost) || 0;
      const words = body.choices?.[0]?.message?.content;
      if (r.ok && typeof words === 'string' && words.trim()) { said = { text: words, by: model.name }; break; }
    } catch { cost += HOLD / 4; }
  }
  await add(cost - HOLD);
  return said ? answer(200, said) : answer(502, { error: 'The coach did not answer.' });
}
