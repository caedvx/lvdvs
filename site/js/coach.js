import { Chess } from '../vendor/chess.js';

export const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
export const NAME = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
const other = c => (c === 'w' ? 'b' : 'w');
export const side = c => (c === 'w' ? 'White' : 'Black');
export const THEMES = {
  hanging: 'Pieces left hanging',
  capture: 'Captures missed',
  mate: 'Checkmates missed',
  tactic: 'Tactics missed',
  position: 'Stronger moves missed',
};

export const toMove = uci => ({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
export const toUci = m => m.from + m.to + (m.promotion ?? '');
const play = (chess, uci) => { try { return chess.move(toMove(uci)); } catch { return null; } };

function balance(chess, color) {
  let sum = 0;
  for (const row of chess.board()) for (const p of row) if (p) sum += p.color === color ? VALUE[p.type] : -VALUE[p.type];
  return sum;
}

// Material the side to move wins along a line: `first` once the opening
// captures are over, `last` at the last calm point within six plies.
export function swing(fen, pv = []) {
  const chess = new Chess(fen);
  const me = chess.turn();
  const start = balance(chess, me);
  const sans = [];
  let first = null, last = 0, lastAt = 0;
  for (let i = 0; i < Math.min(pv.length, 6); i++) {
    const move = play(chess, pv[i]);
    if (!move) break;
    sans.push(move.san);
    const after = new Chess(chess.fen());
    const following = pv[i + 1] && play(after, pv[i + 1]);
    if (following?.captured) continue;
    last = balance(chess, me) - start;
    lastAt = i + 1;
    first ??= last;
  }
  return { first: first ?? 0, last, sans: sans.slice(0, Math.max(lastAt, 1)) };
}

// Pieces of `color` that can be taken at a profit right now.
export function loose(fen, color) {
  const chess = new Chess(fen);
  const out = [];
  for (const row of chess.board()) {
    for (const p of row) {
      if (!p || p.color !== color || VALUE[p.type] < 3) continue;
      const attackers = chess.attackers(p.square, other(color)).map(s => chess.get(s).type);
      if (!attackers.length) continue;
      const guarded = chess.attackers(p.square, color).length > 0;
      const cheapest = Math.min(...attackers.filter(t => t !== 'k').map(t => VALUE[t]));
      if (!guarded || cheapest < VALUE[p.type]) out.push({ square: p.square, type: p.type });
    }
  }
  return out;
}

function forked(afterFen, move) {
  const chess = new Chess(afterFen);
  const own = VALUE[move.piece];
  const hit = [];
  for (const row of chess.board()) {
    for (const p of row) {
      if (!p || p.color === move.color) continue;
      if (!chess.attackers(p.square, move.color).includes(move.to)) continue;
      const guarded = chess.attackers(p.square, p.color).length > 0;
      if (p.type === 'k' || (VALUE[p.type] >= 3 && (VALUE[p.type] > own || !guarded))) hit.push(p);
    }
  }
  return hit.length >= 2 ? hit : null;
}

const worth = n => (n <= 0 ? 'nothing' : n === 1 ? 'a pawn' : n === 2 ? 'two points of material, like a knight for a pawn' : n === 3 ? 'three points, like a knight or bishop' : n === 4 ? 'four points, more than a knight' : n === 5 ? 'five points, a rook' : n < 9 ? `${n} points, more than a rook` : n === 9 ? 'nine points, a queen' : `${n} points, more than a queen`);
const listed = pieces => pieces.map(p => NAME[p.type]).join(' and ');
const line = sans => sans.join(', ');

// What the best move does, as three steps: question, focus, answer.
export function hintFor(fen, before) {
  const chess = new Chess(fen);
  const me = chess.turn(), foe = side(other(me));
  const inCheck = chess.inCheck();
  const danger = loose(fen, me);
  const best = play(chess, before.pv[0]);
  const gain = swing(fen, before.pv);
  const base = { best: before.pv[0], san: best.san, focus: [best.from] };
  const piece = `Look at your ${NAME[best.piece]} on ${best.from}.`;
  if (before.mate > 0 && before.mate <= 4) {
    const one = before.mate === 1;
    return { ...base, theme: 'mate',
      question: one ? 'You can checkmate in one move. Which checks do you have?' : `There is a forced checkmate in ${before.mate}. Start with the checks.`,
      focusText: piece,
      answer: one ? `${best.san} is checkmate.` : `${best.san} starts it. The line is ${line(gain.sans)}.` };
  }
  if (best.captured && gain.first >= 1) {
    return { ...base, theme: 'capture',
      question: `${foe} has something you can take at a profit. What is badly guarded?`,
      focusText: `${piece} What can it take?`,
      answer: `${best.san} takes the ${NAME[best.captured]} on ${best.to}. ${gain.first >= VALUE[best.captured] ? `${foe} gets nothing back for it.` : `After the trades you are up ${worth(gain.first)}.`}` };
  }
  if (inCheck) {
    return { ...base, theme: 'position',
      question: 'You are in check. Move the king, block, or take the attacker: which one costs you least?',
      focusText: piece, answer: `${best.san} handles the check best.` };
  }
  const forkedPieces = forked(chess.fen(), best);
  if (forkedPieces && gain.last >= 1) {
    return { ...base, theme: 'tactic',
      question: 'One of your moves attacks two things at once. Can you find it?',
      focusText: piece,
      answer: `${best.san} attacks the ${listed(forkedPieces)} together. ${foe} cannot save everything.` };
  }
  const saved = danger.find(d => d.square === best.from || !loose(chess.fen(), me).some(x => x.square === d.square));
  if (saved) {
    return { ...base, theme: 'hanging', focus: [saved.square],
      question: 'One of your pieces is in danger. Which one, and what attacks it?',
      focusText: `Your ${NAME[saved.type]} on ${saved.square} can be taken.`,
      answer: saved.square === best.from ? `${best.san} takes the ${NAME[saved.type]} out of danger.` : `${best.san} deals with the threat to your ${NAME[saved.type]} on ${saved.square}.` };
  }
  if (gain.last >= 2) {
    return { ...base, theme: 'tactic',
      question: best.san.includes('+') ? 'Go through every check you have. One of them wins something.' : 'A quiet-looking move wins material here. What can you attack that has no good way out?',
      focusText: piece, answer: `${best.san} wins ${worth(gain.last)}. The line is ${line(gain.sans)}.` };
  }
  if (best.isKingsideCastle() || best.isQueensideCastle()) {
    return { ...base, theme: 'position', question: 'Nothing is loose. How safe is your king in the middle?',
      focusText: 'Look at your king and rook.', answer: `${best.san}. Castling hides the king and brings the rook into play.` };
  }
  const home = me === 'w' ? '1' : '8';
  if ('nb'.includes(best.piece) && best.from[1] === home) {
    return { ...base, theme: 'position', question: 'Nothing is loose. Which of your pieces has not moved yet?',
      focusText: piece, answer: `${best.san} brings the ${NAME[best.piece]} into the game.` };
  }
  return { ...base, theme: best.san.includes('+') ? 'tactic' : 'position',
    question: best.san.includes('+') ? 'Go through every check you have. One of them is strong.' : `Nothing is free right now. Which move makes your position better and stops what ${foe} wants?`,
    focusText: piece, answer: `${best.san} is strongest. The expected line is ${line(gain.sans)}.` };
}

// Why a move is a mistake. `after` is the engine result from the opponent's side.
export function explainMistake(fen, uci, before, after) {
  const chess = new Chess(fen);
  const me = chess.turn(), foe = side(other(me));
  const already = loose(fen, me).map(p => p.square);
  const move = play(chess, uci);
  const afterFen = chess.fen();
  const hint = hintFor(fen, before);
  const better = `Better: ${hint.answer}`;
  const base = { best: hint.best, bestSan: hint.san, played: move.san, reply: null };

  if (chess.isDraw() && before.cp > 150) {
    return { ...base, theme: hint.theme, focus: [move.to],
      question: chess.isStalemate() ? `After ${move.san}, does ${foe} have any legal move?` : 'You are winning. What happens to the game after this move?',
      focusText: chess.isStalemate() ? `${foe} would have no move and no check. That is stalemate, a draw.` : 'This ends the game as a draw.',
      answer: `You are winning, so avoid the draw. ${better}` };
  }

  const probe = new Chess(afterFen);
  const reply = after.pv?.[0] ? play(probe, after.pv[0]) : null;
  if (!reply) return { ...base, theme: hint.theme, focus: hint.focus, question: hint.question, focusText: hint.focusText, answer: better };
  base.reply = after.pv[0];

  if (after.mate > 0 && after.mate <= 4) {
    return { ...base, theme: 'mate', focus: [reply.from],
      question: `Is your king safe after ${move.san}? Look at every check ${foe} would have.`,
      focusText: `Watch the ${NAME[reply.piece]} on ${reply.from}.`,
      answer: `${reply.san} ${after.mate === 1 ? 'is checkmate' : `leads to checkmate in ${after.mate}`}. ${better}` };
  }
  if (before.mate > 0 && before.mate <= 4 && !(after.mate < 0)) {
    return { ...base, theme: 'mate', focus: hint.focus, question: hint.question, focusText: hint.focusText, answer: hint.answer };
  }

  const cost = swing(afterFen, after.pv);
  const missed = hint.theme === 'capture' ? swing(fen, before.pv).first : 0;
  if (reply.captured && cost.first >= 1 && cost.first >= missed) {
    const lost = NAME[reply.captured];
    const landed = reply.to === move.to;
    const was = already.includes(reply.to);
    const more = after.cp - Math.max(-before.cp, -1000) > 400 + 100 * cost.first;
    const result = after.mate > 0 ? `${reply.san} takes the ${lost} and leads to a forced checkmate.`
      : more && cost.sans.length > 1 ? `${reply.san} takes the ${lost}, and it gets worse: ${line(cost.sans)}.` : `${reply.san} wins the ${lost}.`;
    return { ...base, theme: reply.captured === 'p' ? 'position' : 'hanging', focus: landed ? [move.to] : [reply.to],
      question: landed ? `Is ${move.to} a safe square? Count who can take there.` : was ? 'Something of yours was already in danger. Does this move save it?' : `What does ${move.san} stop protecting, or open up?`,
      focusText: `Your ${lost} on ${reply.to} can be taken by the ${NAME[reply.piece]} on ${reply.from}.`,
      answer: `${result} ${better}` };
  }
  if (missed >= 1) {
    return { ...base, theme: 'capture', focus: hint.focus, question: `Before ${move.san}: ${hint.question}`, focusText: hint.focusText, answer: hint.answer };
  }
  const fork = forked(probe.fen(), reply);
  if (fork && cost.last >= 1) {
    return { ...base, theme: 'tactic', focus: fork.map(p => p.square),
      question: `After ${move.san}, can one ${foe} move attack two of your pieces?`,
      focusText: `Your ${listed(fork)} can be hit by the same piece.`,
      answer: `${reply.san} attacks the ${listed(fork)} together. ${better}` };
  }
  if (cost.last >= 2) {
    return { ...base, theme: 'tactic', focus: [reply.from],
      question: `What is ${foe}'s most forcing answer to ${move.san}? Try checks and captures first.`,
      focusText: `Watch the ${NAME[reply.piece]} on ${reply.from}.`,
      answer: `${line(cost.sans)} wins ${worth(cost.last)} for ${foe}. ${better}` };
  }
  return { ...base, theme: hint.theme, focus: hint.focus, question: hint.question, focusText: hint.focusText,
    answer: `${foe}'s best answer to ${move.san} is ${reply.san}. ${better}` };
}
