import { Chess } from '../vendor/chess.js';
import { NAME, loose, toMove, toUci } from './coach.js';
import { GRADES } from './grade.js';
import { describe, makeLesson, material, walkLine } from './lesson.js';
import { MODELS, teachRequest } from './prompt.js';
import { evaluate, loss } from './study.js';
import { flip, threatAfter, verify } from './tutor.js';

const plain = san => san.replace(/[+#]/g, '');
const tell = steps => steps.map(s => `${s.mine ? 'you' : 'they'} ${s.san}: ${s.text}`).join(' ');
const danger = (fen, c) => loose(fen, c).map(p => `${NAME[p.type]} on ${p.square}`);

// The legal moves a question is about: named in notation, by square, or as "take".
export function meant(fen, text, limit = 4) {
  const words = text.toLowerCase();
  const moves = new Chess(fen).moves({ verbose: true });
  const named = moves.filter(m => new RegExp(`(?<![a-z0-9])${plain(m.san).toLowerCase().replace(/-/g, '-?')}(?![a-z0-9])`).test(words));
  const pieces = Object.entries(NAME).filter(([, n]) => words.includes(n)).map(([k]) => k);
  const to = moves.filter(m => words.includes(m.to) && (!pieces.length || pieces.includes(m.piece) || pieces.includes(m.captured)));
  const takes = /\b(take|takes|taking|capture|grab|win|free|trade|eat)\b/.test(words) ? moves.filter(m => m.captured && (!pieces.length || pieces.includes(m.captured) || pieces.includes(m.piece))) : [];
  const castles = /castl/.test(words) ? moves.filter(m => m.san.startsWith('O-O')) : [];
  const exact = [...named, ...to, ...castles];
  return [...new Set((exact.length ? exact : takes).filter(m => !m.promotion || m.promotion === 'q').map(toUci))].slice(0, limit);
}

// Whether the player can castle, and what is in the way.
export function castling(fen, me) {
  const chess = new Chess(fen), rights = chess.getCastlingRights(me), row = me === 'w' ? '1' : '8';
  if (!rights.k && !rights.q) return chess.get(`g${row}`)?.type === 'k' || chess.get(`c${row}`)?.type === 'k' ? 'already done' : 'not possible any more';
  const legal = chess.moves();
  const way = (side, files, san) => {
    if (!rights[side]) return null;
    const block = [...files].map(f => chess.get(f + row) && `${NAME[chess.get(f + row).type]} on ${f + row}`).filter(Boolean);
    return `${side === 'k' ? 'king side' : 'queen side'}: ${legal.some(m => m.replace(/[+#]/, '') === san) ? 'possible now' : block.length ? `in the way: ${block.join(', ')}` : 'not now, the king is in check or would cross an attacked square'}`;
  };
  return [way('k', 'fg', 'O-O'), way('q', 'bcd', 'O-O-O')].filter(Boolean).join('. ');
}

// What stands on the board and what matters in it, for the player to move.
async function scene(engine, g, top) {
  const fen = g.chess.fen(), foe = g.me === 'w' ? 'b' : 'w', points = material(fen, g.me);
  const list = c => g.chess.board().flat().filter(p => p?.color === c).map(p => `${NAME[p.type]} ${p.square}`).join(', ');
  const threat = await threatAfter(engine, fen);
  const aims = threat?.pv?.length && (threat.cp + top.cp >= 100 || threat.mate > 0) ? walkLine(flip(fen), threat.pv.slice(0, 1), g.me)[0] : null;
  const best = top.lines.filter(l => l.pv?.length && loss(top, { cp: -l.cp }) < 6).slice(0, 3);
  return { you_play: g.me === 'w' ? 'White' : 'Black', move_number: Number(fen.split(' ')[5]),
    your_pieces: list(g.me), their_pieces: list(foe),
    material: points === 0 ? 'even' : points > 0 ? `you are up ${points}` : `you are down ${-points}`,
    who_is_better: top.cp > 250 ? 'you, clearly' : top.cp > 80 ? 'you, a little' : top.cp < -250 ? 'they, clearly' : top.cp < -80 ? 'they, a little' : 'about even',
    ...(g.chess.inCheck() ? { you_are_in_check: true } : {}),
    castling: castling(fen, g.me),
    their_threat_now: aims ? `${aims.san}: ${aims.text}` : 'nothing serious',
    your_pieces_in_danger: danger(fen, g.me), their_pieces_in_danger: danger(fen, foe),
    strong_moves: best.map(l => tell(walkLine(fen, l.pv.slice(0, 3), g.me))) };
}

const lastOf = (g, i) => ({ move: g.sans[i], does: describe(g.fens[i], g.ucis[i], g.me).text });

export async function turnFacts(engine, g, { grade = null, before = null, after = null, habit = null } = {}) {
  const n = g.ucis.length, own = n - 2;
  const top = await evaluate(engine, g.fens[n], { movetime: 350, multipv: 3 });
  const facts = { ...await scene(engine, g, top), their_last_move: lastOf(g, n - 1) };
  if (own >= 0) {
    const weak = before && after && ['inaccuracy', 'mistake', 'miss', 'blunder'].includes(grade);
    facts.your_last_move = { ...lastOf(g, own), ...(grade ? { verdict: GRADES[grade].name.toLowerCase() } : {}), ...(weak ? { problem: makeLesson(g.fens[own], g.ucis[own], before, after).why } : {}) };
  }
  if (habit) facts.repeated_habit = `${habit.name}. ${habit.fix}`;
  return facts;
}

export async function askFacts(engine, g, question) {
  const fen = g.chess.fen();
  const top = await evaluate(engine, fen, { movetime: 350, multipv: 3 });
  const facts = { question, ...await scene(engine, g, top) };
  if (g.ucis.length) facts.their_last_move = lastOf(g, g.ucis.length - 1);
  if (g.state === 'held') facts.move_you_just_tried = { move: g.mistake.played, problem: g.lesson.why };
  const asked = [];
  for (const uci of meant(fen, question)) {
    const next = new Chess(fen), { san } = next.move(toMove(uci));
    const after = await evaluate(engine, next.fen(), { movetime: 150 }), lost = loss(top, after);
    asked.push({ move: san, does: describe(fen, uci, g.me).text, verdict: next.isCheckmate() ? 'checkmate' : lost < 3 ? 'strong' : lost < 8 ? 'fine' : lost < 15 ? 'weak' : 'bad', what_happens_next: tell(walkLine(next.fen(), (after.pv ?? []).slice(0, 2), g.me)) });
  }
  if (asked.length) facts.asked_moves = asked;
  return facts;
}

// Reads the answer and keeps only sentences that fit the board. A turn never gives the best move away.
export function readTalk(kind, text, facts, g) {
  let said;
  try { said = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)); } catch { if (kind !== 'ask' || text.includes('{')) return null; said = { answer: text }; }
  const n = g.ucis.length, now = g.fens[n];
  const check = (t, from) => verify(typeof t === 'string' ? t.replace(/\s+[—–]\s+/g, ', ') : t, facts, from, now, g.me, 8);
  if (kind === 'ask') { const answer = check(said.answer, now); return answer ? { answer } : null; }
  const secret = facts.strong_moves.map(s => plain(s.split(' ')[1].replace(/:$/, '')));
  const open = JSON.stringify([facts.their_last_move, facts.your_last_move, facts.their_threat_now]);
  const kept = check(said.now, g.fens[n - 1]).split(/(?<=[.!?])\s+/).filter(s => !secret.some(m => !open.includes(m) && new RegExp(`(?<![A-Za-z0-9])${m}(?![A-Za-z0-9])`).test(s))).join(' ');
  return kept ? { last: check(said.last, g.fens[Math.max(0, n - 2)]), now: kept } : null;
}

// With a key the browser asks OpenRouter itself. Members go through the server, which holds the key.
export async function talk(kind, facts, chat, { key = null, code = null, onCost = () => {}, signal } = {}) {
  let last;
  for (const model of key ? MODELS.filter(m => m.paid) : [null]) {
    try {
      const signals = AbortSignal.any([AbortSignal.timeout(model ? 12000 : 25000), ...(signal ? [signal] : [])]);
      const r = model ? await fetch('https://openrouter.ai/api/v1/chat/completions', { method: 'POST', signal: signals, headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(teachRequest(model, kind, facts, chat)) })
        : await fetch('/api/live', { method: 'POST', signal: signals, headers: { Authorization: `Bearer ${code}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ kind, facts, chat }) });
      const body = await r.json().catch(() => ({}));
      if (model) onCost(Number(body.usage?.cost) || 0);
      const text = model ? body.choices?.[0]?.message?.content : body.text;
      if (r.ok && text) return text;
      last = Object.assign(new Error(typeof body.error === 'string' ? body.error : 'The coach did not answer.'), { used: !!body.used });
    } catch (e) {
      if (signal?.aborted) throw e;
      last = new Error('The coach did not answer.');
    }
  }
  throw last;
}
