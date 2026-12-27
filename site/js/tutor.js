import { Chess } from '../vendor/chess.js';
import { winChance } from './engine.js';
import { NAME, loose, toMove } from './coach.js';
import { describe, makeLesson, material, walkLine } from './lesson.js';
import { evaluate, loss, positions } from './study.js';

// Paid first: a whole game costs about 0.2 cents. Without credit the free ones take over.
export const MODELS = [
  { id: 'z-ai/glm-5.3-flash', name: 'GLM 5.3 Flash', wait: 45000, paid: true },
  { id: 'xiaomi/mimo-v2.6-flash', name: 'MiMo 2.6 Flash', wait: 45000, paid: true },
  { id: 'prime-intellect/intellect-4:free', name: 'Intellect 4', wait: 60000 },
  { id: 'z-ai/glm-5.3:free', name: 'GLM 5.3', wait: 60000 },
  { id: 'particle-ai/particle-1:free', name: 'Particle 1', wait: 150000, slow: true },
];
const API = 'https://openrouter.ai/api/v1';
const CHUNK = 22;

const SYSTEM = `You are a chess coach going through a finished game with one of the players, a beginner rated about 500. "you" is that player, "they" is the opponent, in the facts and in your answer.
For each move, write "text": 1 to 3 short plain sentences that answer "what is the point of this move, and what should you have been thinking?". Connect the facts into a reason: link the move to what was attacked, guarded, threatened, or left undone in the moves around it. For a move of theirs, say what it means for you now: what to watch or what chance it gives you. For a slip or mistake, say what it overlooks and why the better move fixes that.
Rules:
- All chess claims must come from the facts. Never add a piece, square, threat, plan or move that is not there. A piece is only guarded or attacked if the facts say so.
- Talk about the position at that move. Pieces that move there later are not there yet.
- "does" is already shown to the reader beside your text, so do not repeat it. Add what it does not say.
- Never write percentages, "best move", "small slip", "big mistake" or "joins the game". No praise, no filler.
- If a move has "repeated_habit", the player keeps making this kind of mistake. End with one short sentence that names the check to do before moving.
- Explain terms simply. Say which piece, not only the square.
Example of good text: "Your e5 pawn had only this knight looking after it. Once it hops away, their knight on f3 can simply take the pawn. Capturing on d5 first would have kept things even."
Cover every move. Answer with JSON only: {"moves":[{"n":1,"text":"..."}]}`;

const other = c => (c === 'w' ? 'b' : 'w');
const flip = fen => {
  const f = fen.split(' ');
  f[1] = other(f[1]);
  f[3] = '-';
  return f.join(' ');
};

// The opponent's reply is skipped, so the engine shows what the mover is aiming at.
async function threatAfter(engine, fen) {
  const chess = new Chess(fen);
  if (chess.inCheck() || chess.isGameOver()) return null;
  try { return await evaluate(engine, flip(fen), { movetime: 50 }); } catch { return null; }
}

function touched(fen, sq, mover, me) {
  const chess = new Chess(fen);
  const attacks = [], guards = [];
  for (const row of chess.board()) {
    for (const p of row) {
      if (!p || p.square === sq || !chess.attackers(p.square, mover).includes(sq)) continue;
      const name = `${p.color === me ? 'your' : 'their'} ${NAME[p.type]} on ${p.square}`;
      if (p.color !== mover) attacks.push(p.type === 'k' ? name : `${name} (${chess.attackers(p.square, p.color).length ? 'guarded' : 'not guarded'})`);
      else if (p.type !== 'k') guards.push(`${name}${chess.attackers(p.square, other(mover)).length ? ' (it is attacked)' : ''}`);
    }
  }
  return { attacks, guards };
}

// Everything the model may use about one move, taken from the board and the engine.
export function factsFor(game, pos, i, before, after, threat, { grade = null, habit = null } = {}) {
  const fen = pos[i].fen, next = pos[i + 1].fen, uci = game.moves[i];
  const mover = fen.split(' ')[1], mine = mover === game.me;
  const lost = Math.round(loss(before, after));
  const best = uci === before.pv?.[0];
  const line = (from, ucis) => walkLine(from, ucis ?? [], game.me);
  const tell = steps => steps.map(s => `${s.mine ? 'you' : 'they'} ${s.san}: ${s.text}`).join(' ');
  const better = best || lost < 3 ? [] : line(fen, before.pv?.slice(0, 3));
  const { attacks, guards } = touched(next, uci.slice(2, 4), mover, game.me);
  const risk = c => loose(next, c).map(p => `${NAME[p.type]} on ${p.square}`).join(', ') || 'none';
  const points = material(next, game.me);
  const aims = threat?.pv?.length && after && (threat.cp + after.cp >= 100 || threat.mate > 0) ? line(flip(next), threat.pv.slice(0, 1))[0] : null;
  return { n: i + 1, no: `${fen.split(' ')[5]}${mover === 'w' ? '.' : '...'}`, played_by: mine ? 'you' : 'they', move: pos[i + 1].san,
    verdict: grade ? grade.toLowerCase() : best ? 'best move' : lost < 3 ? 'good' : lost < 8 ? 'small slip' : lost < 15 ? 'mistake' : 'big mistake',
    does: describe(fen, uci, game.me).text,
    your_win_chance_after: `${Math.round(winChance(mine ? -after.cp : after.cp))}%`,
    material: points === 0 ? 'even' : points > 0 ? `you are up ${points}` : `you are down ${-points}`,
    now_attacks: attacks, now_guards: guards,
    threat_if_ignored: aims ? `${aims.san}: ${aims.text}` : 'nothing serious',
    expected_next: tell(line(next, after.pv?.slice(0, 3))),
    ...(better.length ? { better: tell(better) } : {}),
    ...(mine && lost >= 8 && !best ? { cause: makeLesson(fen, uci, before, after).why } : {}),
    ...(habit ? { repeated_habit: habit } : {}),
    your_pieces_in_danger_after: risk(game.me), their_pieces_in_danger_after: risk(other(game.me)) };
}

const KIND = Object.fromEntries(Object.entries(NAME).map(([k, v]) => [v, k]));
const PIECE = '(pawn|knight|bishop|rook|queen|king)';

// Drops every sentence that names a move, piece or square the position does not have.
export function verify(text, facts, fen, next, me) {
  if (typeof text !== 'string') return '';
  const known = JSON.stringify(facts);
  const boards = [new Chess(fen), new Chess(next)];
  const sans = new Set((known.match(/\b(?:[KQRBN][a-h1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8]|O-O(?:-O)?|[a-h][1-8])\b/g) ?? []));
  const mover = fen.split(' ')[1];
  const reach = new Set();
  for (const f of 'abcdefgh') for (let r = 1; r <= 8; r++) if (boards[1].attackers(f + r, mover).includes(facts.to ?? '')) reach.add(f + r);
  const stands = (whose, kind, sq) => boards.some(b => {
    const p = b.get(sq);
    return p && p.type === KIND[kind] && (!whose || (whose.toLowerCase() === 'your') === (p.color === me));
  }) || known.includes(`${kind} on ${sq}`);
  const honest = s => {
    if (/\d\s?%|best move|small slip|big mistake/i.test(s)) return false;
    for (const m of s.matchAll(new RegExp(`(?:\\b(your|their) )?${PIECE} (?:on|from|at) ([a-h][1-8])`, 'gi'))) if (!stands(m[1], m[2].toLowerCase(), m[3])) return false;
    for (const m of s.matchAll(new RegExp(`(?:\\b(your|their) )?\\b([a-h][1-8])[- ]${PIECE}`, 'gi'))) if (!stands(m[1], m[3].toLowerCase(), m[2])) return false;
    for (const [san] of s.matchAll(/\b(?:[KQRBN][a-h1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8]|O-O(?:-O)?)\b/g)) if (!sans.has(san)) return false;
    for (const [sq] of s.matchAll(/\b[a-h][1-8]\b/g)) if (!sans.has(sq) && !known.includes(sq) && !boards.some(b => b.get(sq)) && !reach.has(sq)) return false;
    return true;
  };
  const kept = text.replace(/\s+/g, ' ').trim().slice(0, 700).split(/(?<=[.!?])\s+/).filter(honest).join(' ');
  return kept.length >= 25 ? kept : '';
}

export function readAnswer(text) {
  try {
    const list = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)).moves;
    return Array.isArray(list) ? list.filter(m => m && Number.isInteger(m.n)) : [];
  } catch { return []; }
}

async function call(key, model, facts, onCost) {
  const r = await fetch(`${API}/chat/completions`, { method: 'POST', signal: AbortSignal.timeout(model.wait),
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: model.id, temperature: 0.4, reasoning: { effort: 'low' }, max_tokens: 9000, usage: { include: true },
      ...(model.paid ? { provider: { sort: 'price', max_price: { prompt: 0.3, completion: 0.6 } } } : {}),
      messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: JSON.stringify(facts) }] }) });
  const body = await r.json().catch(() => ({}));
  if (r.status === 401) throw Object.assign(new Error('OpenRouter does not accept that key.'), { final: true });
  if (r.status === 402) throw Object.assign(new Error('No credit left.'), { broke: true });
  if (r.status === 429 && /per-day|per day/i.test(JSON.stringify(body))) throw Object.assign(new Error('Today\'s free requests are used up. They come back at midnight UTC.'), { final: true });
  if (!r.ok || body.error) throw new Error(body.error?.message ?? `OpenRouter answered ${r.status}.`);
  onCost(Number(body.usage?.cost) || 0);
  return readAnswer(body.choices?.[0]?.message?.content ?? '');
}

// Tries each model until one answers.
async function ask(key, facts, used, onCost) {
  let broke = false;
  for (const pause of [0, 12000, 25000, 45000, 60000, 60000]) {
    if (pause) await new Promise(r => setTimeout(r, pause));
    for (const model of MODELS) {
      if ((model.slow && !pause) || (model.paid && broke)) continue;
      try {
        const list = await call(key, model, facts, onCost);
        if (!list.length) continue;
        used.add(model.name);
        return list;
      } catch (e) {
        if (e.final) throw e;
        broke ||= !!e.broke;
        console.info(`LVDVS coach: ${model.name}: ${e.message}`);
      }
    }
  }
  throw new Error('The language models are busy. Try again in a few minutes.');
}

// One move of a running game. Only paid models: free ones are too slow and allow too few requests.
export async function explainMove(key, game, i, before, after, extra, onCost = () => {}) {
  const pos = positions(game);
  const facts = factsFor(game, pos, i, before, after, null, extra);
  for (const model of MODELS.filter(m => m.paid)) {
    try {
      const [answer] = await call(key, { ...model, wait: 9000 }, [facts], onCost);
      const text = verify(answer?.text, { ...facts, to: game.moves[i].slice(2, 4) }, pos[i].fen, pos[i + 1].fen, game.me);
      if (text) return { text, by: model.name };
    } catch (e) {
      if (e.final || e.broke) throw e;
    }
  }
  return null;
}

export async function quota(key) {
  try {
    const r = await fetch(`${API}/key`, { headers: { Authorization: `Bearer ${key}` } });
    if (r.status === 401) return { bad: true };
    const { data } = await r.json();
    return { left: data?.free_model_daily_requests?.remaining ?? null, paid: data?.is_free_tier === false && data.limit_remaining !== 0,
      usage: data && { month: data.usage_monthly, all: data.usage, left: data.limit_remaining } };
  } catch { return { left: null }; }
}

// Explains the moves in `only` (or every move) that are not in `have`. `about(i)` adds the grade and habit of a move. `onNotes` gets { index: text } as each part arrives.
export async function explainGame(engine, game, key, { have = {}, only = null, about = () => ({}), onNotes = () => {}, onProgress = () => {}, onCost = () => {} } = {}) {
  const pos = positions(game);
  const all = [], notes = {}, used = new Set(), calls = [];
  let done = 0, failed = null;
  const todo = game.moves.map((_, i) => i).filter(i => !have[i] && (!only || only.includes(i)));
  const step = n => { done += n; onProgress(Math.min(1, done / (todo.length * 2))); };
  const run = async list => {
    try {
      const answer = await ask(key, list.map(({ to, ...f }) => f), used, onCost);
      const fresh = {};
      for (const f of list) {
        const i = f.n - 1;
        const text = verify(answer.find(m => m.n === f.n)?.text, f, pos[i].fen, pos[i + 1].fen, game.me);
        if (text) fresh[i] = text;
      }
      Object.assign(notes, fresh);
      onNotes(fresh);
    } catch (e) { failed = e; }
    step(list.length);
  };
  const evals = {};
  const look = async i => (evals[i] ??= await evaluate(engine, pos[i].fen, { movetime: 100 }));
  let part = [];
  for (const i of todo) {
    if (failed?.final) break;
    const before = await look(i), after = await look(i + 1);
    part.push({ ...factsFor(game, pos, i, before, after, await threatAfter(engine, pos[i + 1].fen), about(i)), to: game.moves[i].slice(2, 4) });
    step(1);
    if (part.length === CHUNK || i === todo.at(-1)) { all.push(...part); calls.push(run(part)); part = []; }
  }
  await Promise.all(calls);
  const missing = all.filter(f => !notes[f.n - 1]);
  if (!failed && missing.length > 4) await run(missing.slice(0, CHUNK));
  return { notes, models: [...used], error: Object.keys(notes).length ? null : failed?.message, partial: !!failed };
}
