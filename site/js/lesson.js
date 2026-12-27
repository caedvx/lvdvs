import { Chess } from '../vendor/chess.js';
import { NAME, VALUE, loose, toMove } from './coach.js';
import { winChance } from './engine.js';

const other = c => (c === 'w' ? 'b' : 'w');
const POINTS = ['', 'a pawn', 'the value of two pawns', 'a piece', 'more than a piece', 'a rook', 'more than a rook', 'more than a rook', 'more than a rook', 'a queen'];
export const amount = n => POINTS[n] ?? 'more than a queen';

export function material(fen, color) {
  let sum = 0;
  for (const c of fen.split(' ')[0]) {
    const v = VALUE[c.toLowerCase()];
    if (v) sum += (c < 'a') === (color === 'w') ? v : -v;
  }
  return sum;
}

function tryMove(chess, uci) {
  try { return chess.move(toMove(uci)); } catch { return null; }
}

function between(a, b, sq) {
  const at = s => [s.charCodeAt(0), Number(s[1])];
  const [ax, ay] = at(a), [bx, by] = at(b), [x, y] = at(sq);
  const dx = bx - ax, dy = by - ay;
  if (dx && dy && Math.abs(dx) !== Math.abs(dy)) return false;
  const n = Math.max(Math.abs(dx), Math.abs(dy));
  for (let i = 1; i < n; i++) if (ax + (dx / n) * i === x && ay + (dy / n) * i === y) return true;
  return false;
}

// The mate the side that just moved would give if it could move again.
function mateThreat(fen) {
  const f = fen.split(' ');
  f[1] = other(f[1]);
  f[3] = '-';
  try {
    const chess = new Chess(f.join(' '));
    if (chess.isAttacked(chess.findPiece({ type: 'k', color: other(f[1]) })[0], f[1])) return null;
    return chess.moves().find(m => m.endsWith('#')) ?? null;
  } catch { return null; }
}

function isPassed(chess, square, color) {
  const file = square.charCodeAt(0), rank = Number(square[1]);
  for (const s of chess.findPiece({ type: 'p', color: other(color) })) {
    const ahead = color === 'w' ? Number(s[1]) > rank : Number(s[1]) < rank;
    if (ahead && Math.abs(s.charCodeAt(0) - file) <= 1) return false;
  }
  return true;
}

const weight = t => (t === 'k' ? 100 : VALUE[t]);
const CENTRE = ['d4', 'e4', 'd5', 'e5'];

// Why a move that takes nothing and attacks nothing is still played.
function purpose(chess, before, move, later) {
  const { color, piece, from, to } = move;
  const name = NAME[piece];
  const home = color === 'w' ? '1' : '8';
  if (move.isKingsideCastle() || move.isQueensideCastle()) return 'Castling tucks the king away behind its pawns and brings the rook toward the middle.';
  if (piece === 'p' && (color === 'w' ? Number(to[1]) : 9 - Number(to[1])) >= 5 && isPassed(chess, to, color)) return 'No enemy pawn can stop this one, and it gets closer to becoming a queen.';
  if (later?.captured && later.from === to) return `The ${name} heads for the ${NAME[later.captured]} on ${later.to}.`;
  if ('nb'.includes(piece) && from[1] === home && to[1] !== home) return `The ${name} leaves its starting square and joins the game.`;
  if (piece === 'p' && CENTRE.includes(to)) return 'The pawn claims space in the centre.';
  const near = sq => Math.max(Math.abs(sq.charCodeAt(0) - 100.5), Math.abs(Number(sq[1]) - 4.5));
  if (piece === 'k') return !/q/i.test(chess.fen().split(' ')[0]) && near(to) < near(from) ? 'In an endgame the king can walk toward the centre and help.' : 'The king steps to another square.';
  if (piece === 'r' && !chess.findPiece({ type: 'p', color }).some(s => s[0] === to[0])) return `The rook takes the ${to[0]}-file, where no pawn of its own is in the way.`;
  const covers = CENTRE.filter(s => chess.attackers(s, color).includes(to) && !before.attackers(s, color).includes(from));
  if (covers.length && piece !== 'q') return `The ${name} now covers ${covers.join(' and ')} in the centre.`;
  if (later && (later.captured || later.san.includes('+'))) return `This prepares ${later.san}.`;
  return 'A quiet move.';
}

// What one move does, in plain words, seen from `me`. `prev` is the move before
// it in the line, `next` the answer and `later` the same side's following move.
export function describe(fen, uci, me, { prev = null, next = null, later = null } = {}) {
  const chess = new Chess(fen);
  const wasCheck = chess.inCheck();
  const move = tryMove(chess, uci);
  if (!move) return null;
  const after = move.after;
  const mine = move.color === me;
  const foe = other(move.color);
  const who = mine ? 'You' : 'They';
  const their = mine ? 'their' : 'your';
  const its = mine ? 'your' : 'their';
  const piece = NAME[move.piece];
  const facts = [];
  const marks = [];

  if (chess.isCheckmate()) return { move, after, marks: [move.to], text: 'Checkmate. The king is attacked and has no way out.' };
  if (chess.isStalemate()) return { move, after, marks: [], text: `Stalemate: ${mine ? 'they have' : 'you have'} no legal move and no check, so the game is a draw.` };

  if (move.captured) {
    const lost = NAME[move.captured];
    const back = next?.captured && next.to === move.to;
    const [won, paid] = [weight(move.captured), weight(move.piece)];
    if (prev?.captured && prev.to === move.to) facts.push(`${who} take back on ${move.to}.`);
    else if (!chess.attackers(move.to, foe).length) facts.push(`${who} take ${their} ${lost} on ${move.to}, which nothing guards.`);
    else if (won > paid) facts.push(`${who} take ${their} ${lost} with ${move.piece === 'p' ? 'just a pawn' : `a ${piece}`}, a good deal even if it is taken back.`);
    else if (back && won === paid) facts.push(`${who} start a trade: ${piece} for ${lost}.`);
    else if (back) facts.push(`${who} take the ${lost} and give up the ${piece} for it.`);
    else if (next) facts.push(`${who} take ${their} ${lost}. Taking back is possible, but not the best answer.`);
    else facts.push(`${who} take ${their} ${lost}, and it can be taken back.`);
  }
  if (move.promotion) facts.push(`The pawn becomes a ${NAME[move.promotion]}.`);

  const hit = [];
  for (const row of chess.board()) {
    for (const p of row) {
      if (!p || p.color !== foe || !chess.attackers(p.square, move.color).includes(move.to)) continue;
      const guarded = chess.attackers(p.square, foe).length > 0;
      if (p.type === 'k' || (VALUE[p.type] >= 3 && (VALUE[p.type] > weight(move.piece) || !guarded))) hit.push({ ...p, guarded });
    }
  }
  const safe = !loose(after, move.color).some(p => p.square === move.to);
  if (hit.length >= 2 && safe) {
    const names = hit.filter(p => p.type !== 'k').map(p => NAME[p.type]);
    const all = names.length === 2 && names[0] === names[1] ? `both ${their} ${names[0]}s` : `${their} ${names.join(' and ')}`;
    facts.push(names.length < hit.length ? `Check, and it hits ${all} at the same time.` : `It attacks ${all} at the same time. Usually only one can be saved.`);
    marks.push(...hit.map(p => p.square));
  } else {
    if (chess.inCheck()) facts.push(`Check, so ${mine ? 'they have' : 'you have'} to answer it before anything else.`);
    const target = hit.find(p => p.type !== 'k');
    if (target && !(next?.captured && next.to === move.to)) {
      facts.push(`It attacks ${their} ${NAME[target.type]} on ${target.square}, ${target.guarded ? `worth more than the ${piece}` : 'which nothing guards'}.`);
      marks.push(target.square);
    }
  }

  const beforeLoose = loose(fen, foe).map(p => p.square);
  const opened = loose(after, foe).find(p => !beforeLoose.includes(p.square) && !hit.some(h => h.square === p.square) && p.square !== move.to
    && chess.attackers(p.square, move.color).some(a => a !== move.to && between(a, p.square, move.from)));
  if (opened) {
    facts.push(`Moving away opens a line to ${their} ${NAME[opened.type]} on ${opened.square}.`);
    marks.push(opened.square);
  }
  if (!chess.inCheck()) {
    const mate = mateThreat(after);
    if (mate) facts.unshift(`This threatens checkmate with ${mate.replace('#', '')}.`);
  }
  if (wasCheck && !move.captured) facts.unshift(move.piece === 'k' ? 'The king steps out of check.' : 'This blocks the check.');

  const danger = loose(fen, move.color);
  const still = loose(after, move.color);
  if (facts.length < 2 && !wasCheck) {
    const fled = danger.find(p => p.square === move.from);
    const helped = danger.find(p => p.square !== move.from && !still.some(s => s.square === p.square));
    if (fled && !still.some(s => s.square === move.to)) facts.push(`The ${piece} on ${move.from} was in danger, and here it is safe.`);
    else if (helped && !move.captured) { facts.push(`It protects ${its} ${NAME[helped.type]} on ${helped.square}, which was in danger.`); marks.push(helped.square); }
  }
  const quiet = !facts.length;
  if (quiet) {
    const pawn = chess.findPiece({ type: 'p', color: foe }).find(sq => chess.attackers(sq, move.color).includes(move.to) && !chess.attackers(sq, foe).length);
    if (pawn && !(later?.captured && later.from === move.to)) { facts.push(`It attacks ${their} pawn on ${pawn}, which nothing guards.`); marks.push(pawn); }
    else facts.push(purpose(chess, new Chess(fen), move, later));
  }
  return { move, after, marks: [...new Set(marks)], quiet, text: facts.slice(0, 2).join(' ') };
}

// How much of an engine line to show: up to where the trades are over.
function settled(fen, pv, color, quiet, max = 7) {
  const chess = new Chess(fen);
  const start = material(fen, color);
  const calm = [];
  let n = 0;
  for (const uci of pv.slice(0, max)) {
    const move = tryMove(chess, uci);
    if (!move) break;
    n++;
    if (chess.isGameOver()) return n;
    const next = pv[n] && tryMove(new Chess(move.after), pv[n]);
    const open = next ? next.captured : move.captured && chess.attackers(move.to, chess.turn()).length;
    if (!open) calm.push([n, material(move.after, color) - start]);
  }
  if (!calm.length) return Math.min(n, quiet);
  const final = calm.at(-1)[1];
  if (final === 0) return calm.find(([i]) => i >= quiet)?.[0] ?? calm.at(-1)[0];
  return calm.find(([, v]) => v === final)[0];
}

// Material won once the first exchange is over.
function firstGain(steps) {
  const i = steps.findIndex((s, k) => !steps[k + 1]?.san.includes('x'));
  return steps[i]?.net ?? 0;
}

export function walkLine(fen, ucis, me) {
  const start = material(fen, me);
  const steps = [];
  const moves = [];
  const chess = new Chess(fen);
  for (const uci of ucis) {
    const move = tryMove(chess, uci);
    if (!move) break;
    moves.push(move);
  }
  let at = fen;
  for (const [i, uci] of ucis.slice(0, moves.length).entries()) {
    const d = describe(at, uci, me, { prev: moves[i - 1], next: moves[i + 1], later: moves[i + 2] });
    const [, turn, , , , full] = at.split(' ');
    steps.push({ uci, san: d.move.san, before: at, fen: d.after, mine: d.move.color === me, no: `${full}${turn === 'w' ? '.' : '…'}`, text: d.text, quiet: d.quiet, marks: d.marks, net: material(d.after, me) - start });
    at = d.after;
  }
  return steps;
}

export function betterLine(fen, before) {
  const me = fen.split(' ')[1];
  return walkLine(fen, before.pv.slice(0, before.mate > 0 ? Math.min(7, before.mate * 2 - 1) : settled(fen, before.pv, me, 3, 5)), me);
}

// Why the played move lets the reply happen.
function causeOf(fen, move, reply) {
  const chess = new Chess(fen);
  const mover = `${NAME[move.piece]} on ${move.from}`;
  if (!reply) return null;
  if (reply.captured) {
    const lost = NAME[reply.captured];
    if (reply.to === move.to) {
      const guards = new Chess(move.after).attackers(move.to, move.color).length;
      return { kind: 'landed', text: `${move.to} is covered by their ${NAME[reply.piece]} on ${reply.from}${guards ? '' : ', and nothing of yours guards it'}.` };
    }
    if (between(reply.from, reply.to, move.from)) return { kind: 'opened', text: `Your ${mover} stood in the way. Now their ${NAME[reply.piece]} on ${reply.from} reaches your ${lost} on ${reply.to}.` };
    const hitBefore = chess.attackers(reply.to, reply.color).includes(reply.from);
    if (hitBefore && chess.attackers(reply.to, move.color).includes(move.from) && !new Chess(move.after).attackers(reply.to, move.color).includes(move.to)) {
      return { kind: 'unguarded', text: `Your ${mover} was guarding the ${lost} on ${reply.to}. When it leaves, the ${lost} can be taken.` };
    }
    if (hitBefore) return { kind: 'ignored', text: `Your ${lost} on ${reply.to} was already attacked by their ${NAME[reply.piece]}, and this move does nothing about it.` };
  }
  if (between(reply.from, reply.to, move.from)) return { kind: 'opened', text: `Your ${mover} was blocking their ${NAME[reply.piece]}. Moving it opens the line.` };
  return null;
}

const keyPart = text => text.split(/(?<=\.) /).find(t => /checkmate|attacks your|your .* at the same|take your|Check/.test(t)) ?? text;

const RULES = {
  recapture: 'When two pieces can take, look at what each one leaves behind.',
  landed: 'Before you let go of a piece, count who can take it on its new square.',
  opened: 'Before a piece moves, look at what stands behind it.',
  unguarded: 'Before a piece moves, ask what it is guarding.',
  ignored: 'After each of their moves, ask what it attacks now.',
  capture: 'Look at every capture first. A free piece beats almost any plan.',
  matein: 'When their king has few squares, try every check before anything else.',
  mated: 'Before you move, look at every check they would have next.',
  fork: 'Two loose pieces are a fork waiting to happen. Keep them guarded.',
  draw: 'When you are far ahead, make sure they still have a legal move.',
  castle: 'Get your king to safety early, before the middle opens.',
  develop: 'Bring out every knight and bishop before moving a piece twice.',
  forcing: 'Before you move, check their checks, their captures and their threats.',
  plan: 'When nothing is hanging, improve your worst piece.',
};

// The whole story of a mistake: why it fails, both lines move by move, and what to remember.
export function makeLesson(fen, uci, before, after) {
  const me = fen.split(' ')[1];
  const chess = new Chess(fen);
  const move = tryMove(chess, uci);
  const pv = after.pv ?? [];
  const count = after.mate > 0 ? Math.min(7, after.mate * 2) : pv.length ? settled(move.after, pv, me, 1) : 0;
  const played = walkLine(fen, [uci, ...pv.slice(0, count)], me);
  const better = betterLine(fen, before);
  const reply = pv[0] ? tryMove(new Chess(move.after), pv[0]) : null;
  const best = better[0];
  if (played[0].quiet) played[0].text = 'Your move.';
  const lost = 0 - (played.at(-1)?.net ?? 0), won = firstGain(better);
  const cause = causeOf(fen, move, reply);
  const loses = lost > 0 || (reply?.captured && played[1]?.net < 0);
  const bestMove = tryMove(new Chess(fen), before.pv[0]);

  let why, rule;
  if (chess.isDraw() && before.cp > 150) {
    why = chess.isStalemate() ? 'You were winning, but now they have no legal move. That is stalemate, a draw.' : 'You were winning, and this move ends the game as a draw.';
    rule = 'draw';
  } else if (after.mate > 0 && after.mate <= 4) {
    why = `${cause?.kind === 'opened' ? `${cause.text} ` : ''}It lets them ${after.mate === 1 ? 'checkmate you at once' : `force checkmate in ${after.mate} moves`}, starting with ${reply.san}.`;
    rule = 'mated';
  } else if (before.mate > 0 && before.mate <= 4 && !(after.mate < 0)) {
    why = `You had ${before.mate === 1 ? `checkmate in one move: ${best.san}` : `a forced checkmate in ${before.mate} moves, starting with ${best.san}`}. This move lets them off.`;
    rule = 'matein';
  } else if (move.captured && bestMove.to === move.to && bestMove.from !== move.from) {
    why = `Both moves take their ${NAME[move.captured]}, but ${best.san} was the better way.${reply && !played[1]?.quiet ? ` Now ${reply.san} comes. ${keyPart(played[1].text)}` : ''}`;
    rule = 'recapture';
  } else if (bestMove.captured && won >= 1 && won >= lost) {
    why = `You could have won ${amount(won)} with ${best.san}.${lost > 0 ? ` Instead you lose ${amount(lost)}.` : ' This move leaves it on the board.'}`;
    rule = 'capture';
  } else if (loses && cause) {
    why = `${cause.text}${lost > 0 ? ` It costs you ${amount(lost)}.` : ''}`;
    rule = cause.kind;
  } else if (lost > 0) {
    const fork = /at the same time/.test(played[1]?.text);
    why = fork ? `It allows ${reply.san}, one move that attacks two things. You end up losing ${amount(lost)}.` : `It allows ${reply.san}, and a few moves later you have lost ${amount(lost)}.`;
    rule = fork ? 'fork' : 'forcing';
  } else if (won > 0) {
    why = `Nothing is lost at once, but ${best.san} would have won ${amount(won)}.`;
    rule = 'forcing';
  } else {
    why = `No piece is lost at once. ${best.san} was much stronger${reply && !played[1]?.quiet ? `, and now ${reply.san} comes. ${keyPart(played[1].text)}` : reply ? `. After ${reply.san} they have the easier game.` : ', and this gives that chance away.'}`;
    rule = bestMove.isKingsideCastle() || bestMove.isQueensideCastle() ? 'castle' : best.text.includes('starting square') ? 'develop' : reply?.san.includes('+') ? 'forcing' : 'plan';
  }
  return { me, fen, why, rule: RULES[rule], kind: rule, played, better, lost, won };
}

// What the better move does about the reply that punished the played one.
function defused(fen, best, played) {
  const answer = played[1];
  if (!answer || answer.mine || answer.uci.slice(2, 4) === played[0].uci.slice(2, 4)) return '';
  const chess = new Chess(tryMove(new Chess(fen), best).after);
  const was = tryMove(new Chess(answer.before), answer.uci), now = tryMove(chess, answer.uci), san = answer.san.replace(/[+#]/, '');
  if (!now) return `It rules out ${san}.`;
  if (/[+#]/.test(was.san) && !/[+#]/.test(now.san)) return `After it, ${san} is no longer check.`;
  if (!was.captured) return '';
  const lost = NAME[was.captured], guards = f => new Chess(f).attackers(was.to, was.color === 'w' ? 'b' : 'w').length;
  if (!now.captured) return `Your ${lost} is no longer on ${was.to} for them to take.`;
  return now.captured === was.captured && !guards(was.after) && guards(now.after) ? `Your ${lost} on ${was.to} is guarded then.` : '';
}

// The move that should have been played, and what it does better.
export function shouldHave({ fen, played, better, lost, won }, before, after) {
  const { san, uci, quiet, text } = better[0], end = better.at(-1).net, bad = played[0].san;
  if (before.mate > 0 && before.mate <= 5) return { san, uci, why: before.mate === 1 ? 'It is checkmate.' : `It forces checkmate in ${before.mate} moves.${quiet ? '' : ` ${text}`}` };
  const facts = [], stop = defused(fen, uci, played);
  if (text !== 'A quiet move.' && !(quiet && stop)) facts.push(text);
  if (stop && (quiet || !facts.length)) facts.push(stop);
  if (after.mate > 0 && !(before.mate < 0)) facts.push(`${bad} lets them checkmate you, this does not.`);
  else if (won > 0 && end > 0) facts.push(`You win ${amount(won)}.`);
  else if (lost > 0 && end >= 0) facts.push(`${bad} loses ${amount(lost)}, this does not.`);
  else if (lost > 0 && -end < lost) facts.push(`You lose only ${amount(-end)} instead of ${amount(lost)}.`);
  const [stay, drop] = [winChance(before.cp), winChance(-after.cp)].map(Math.round);
  if (!facts.length || (facts.length < 2 && stay - drop >= 5)) facts.push(`Your win chance stays at ${stay}% instead of ${drop}%.`);
  return { san, uci, why: facts.join(' ') };
}
