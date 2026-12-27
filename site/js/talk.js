import { GRADES } from './grade.js';
import { describe } from './lesson.js';
import { HABITS, habitOf } from './habits.js';

// What the coach says about every game and every move, without a language model.
// Each line rests on a grade, a win chance, an engine line or the board.

const LEADS = {
  me: {
    brilliant: ['Brilliant! You gave something up, and it works.', 'What a move! It looks like a gift, but it is not.'],
    great: ['Great find! Nothing else came close.', 'That was the only strong move here, and you saw it.', 'Really well spotted. Every other move was clearly worse.'],
    best: ['That is the best move.', 'Exactly right.', 'Spot on.', 'I would play the same.', 'Well played, the engine agrees.', 'Yes, that is the one.'],
    excellent: ['Excellent, nearly the best there is.', 'Very solid.', 'Nice move.', 'Strong choice.', 'Nothing wrong with that.'],
    good: ['A decent move, though there was a bit more in the position.', 'Fine, but not the sharpest.', 'That works.', 'Good enough here.'],
    book: ['A known opening move.', 'Straight from the opening books.', 'Still theory.', 'Many strong players go this way.'],
    forced: ['You had no choice here.', 'The only legal move.'],
    inaccuracy: ['A small slip.', 'Not quite.', 'This lets them breathe a little.', 'There was something better.'],
    mistake: ['This one hurts.', 'Here you went wrong.', 'Let us stop here for a moment.', 'Careful, this gave something away.'],
    miss: ['You missed a chance here.', 'There was something good on the board.', 'So close! Look again at this one.'],
    blunder: ['Ouch. This is a big one.', 'This move cost you a lot.', 'Let us take a good look at this one.', 'This is the kind of move to learn from.'],
  },
  foe: {
    brilliant: ['Hats off, that is a brilliant move by them.'],
    great: ['A great move by them, the only good one.', 'They found the one strong move.'],
    best: ['They found the best move.', 'Good answer from them.', 'They play it right.', 'That is what I expected.', 'No help from them there.'],
    excellent: ['A strong move by them.', 'They keep it solid.', 'A sensible reply.', 'Nothing to complain about on their side.'],
    good: ['A decent reply.', 'They are fine with this.', 'Not their best, but it holds.'],
    book: ['They know this opening too.', 'Also a known move.', 'They follow the theory.'],
    forced: ['They had nothing else.', 'Their only legal move.'],
    inaccuracy: ['They slip a little.', 'Not their best. That helps you.', 'A small gift.'],
    mistake: ['A mistake by them! Is there something for you here?', 'They went wrong. Look for your chance.', 'Now it is your turn to punish something.'],
    miss: ['They missed a chance. Lucky you.', 'They could have hurt you here, and did not.'],
    blunder: ['A big mistake by them! What can you do with it?', 'They just handed you a big chance.', 'Look closely, this move is a gift.'],
  },
};

// `n` counts earlier moves with the same grade by the same side, so a line never comes twice in a row.
// A question comes last, so there is time to think about it.
export function comment(grade, mine, n, facts) {
  const list = LEADS[mine ? 'me' : 'foe'][grade];
  const [, open, question] = /^(.*?[.!])? ?([^.!]*\?)?$/.exec(list[n % list.length]);
  return [open, ...facts.filter(f => f !== 'A quiet move.'), question].filter(Boolean).join(' ');
}

const whiteStarts = g => (g.start ?? ' w').split(' ')[1] !== 'b';
const isMine = (g, i) => (i % 2 === 0) === (whiteStarts(g) === (g.me === 'w'));
const chances = g => g.chance.map(w => (g.me === 'w' ? w : 100 - w));
const moveNo = (g, i) => Number((g.start ?? '').split(' ')[5] || 1) + Math.floor((i + (whiteStarts(g) ? 0 : 1)) / 2);

// How the balance changed, only when it became something else.
function turn(from, to, mine) {
  const zone = c => (c >= 80 ? 2 : c >= 60 ? 1 : c > 40 ? 0 : c > 20 ? -1 : -2);
  const [a, b] = [zone(from), zone(to)];
  if (a === b || Math.abs(to - from) < 5) return '';
  if (b > a) return b === 2 ? 'You are winning now.' : b === 1 ? 'You have the better game now.' : b === 0 ? 'The game is level again.' : 'It is still hard, but you are back in it.';
  return b === -2 ? 'They are winning now.' : b === -1 ? 'They have the better game now.' : b === 0 ? 'The game is level again.' : mine ? 'You are still better, but less than before.' : 'You are still a little better.';
}

// One comment on the move at `ply` (0 is the first). `pos` are the positions, `lesson` the full story of a big mistake.
export function say(g, ply, { grades, pos, lesson = null, repeat = null }) {
  const mine = isMine(g, ply), fen = pos[ply].fen, k = grades?.[ply];
  const prev = ply ? { to: g.moves[ply - 1].slice(2, 4), captured: pos[ply].san.includes('x') } : null;
  const fact = lesson ? lesson.why : k === 'forced' && !pos[ply + 1].san.includes('x') ? '' : describe(fen, g.moves[ply], g.me, { prev }).text;
  if (!k || !g.chance) return fact;
  if (pos[ply + 1].san.endsWith('#')) return mine ? 'Checkmate! That is how you finish a game.' : 'Checkmate. It is over, so let us find out where it started.';
  const n = grades.slice(0, ply).filter((x, i) => x === k && isMine(g, i) === mine).length;
  const c = chances(g), swing = turn(c[ply], c[ply + 1], mine);
  const lost = Math.round(c[ply] - c[ply + 1]);
  const cost = mine && k === 'inaccuracy' && lost >= 5 ? `It costs you about ${lost}% win chance.` : '';
  return comment(k, mine, n, [fact, cost, swing, repeat]);
}

// The habit behind a big mistake, when it already happened earlier in this game.
export function repeated(g, drill) {
  const key = habitOf(drill);
  if (!key) return null;
  const before = g.drills.filter(d => d.ply < drill.ply && habitOf(d) === key).length;
  return before ? `${before === 1 ? 'The second' : before === 2 ? 'The third' : 'Once more'}${before < 3 ? ' time' : ''} this game: ${HABITS[key].name.toLowerCase()}.` : null;
}

// The coach opens the review: how the game went, what was good, where to look.
export function greet(g, { grades, pos }) {
  if (!grades || !g.chance) return '';
  const c = chances(g), own = g.moves.map((_, i) => i).filter(i => isMine(g, i));
  if (!own.length) return '';
  const won = g.result === '1/2-1/2' ? null : /^[01]-[01]$/.test(g.result) ? (g.result === '1-0') === (g.me === 'w') : undefined;
  const low = Math.min(...c.slice(0, -1)), high = Math.max(...c.slice(0, -1));
  const drops = own.map(i => ({ i, d: c[i] - c[i + 1] })).sort((a, b) => b.d - a.d), worst = drops[0];
  const at = i => `move ${moveNo(g, i)}`;
  const early = own.length < 8;
  let story;
  if (won === undefined) story = 'Let us go through this one together.';
  else if (won) story = early ? 'That was quick! A win in a few moves.' : low >= 42 ? 'That game was yours from the opening. Well played!' : low < 25 ? 'What a comeback! You were in real trouble and still won.' : low < 40 ? 'You had to work for it, but you turned it around. Nice win!' : 'A good win. You took over and kept it.';
  else if (won === null) story = high >= 85 ? 'A draw, but you had a winning game. Let us see how it slipped away.' : low <= 15 ? 'A draw from a losing game. That is a save to be proud of!' : 'A draw. Neither side could make the difference.';
  else if (c.at(-1) >= 60) story = 'You lost, but not because of the position: on the board you were better at the end.';
  else if (high >= 80) story = worst.d >= 15 ? `You had a winning game here. It turned on ${at(worst.i)}.` : 'You had a winning game here, and it slipped away bit by bit.';
  else if (worst.d >= 15) story = c[worst.i] >= 40 ? `It was an open game until ${at(worst.i)}. That is where it turned.` : `They got ahead early, and ${at(worst.i)} made it harder.`;
  else story = 'No single disaster. They were a little better, move after move.';

  const count = k => own.filter(i => grades[i] === k).length;
  const star = own.find(i => grades[i] === 'brilliant') ?? own.find(i => grades[i] === 'great');
  const fine = count('best') + count('brilliant') + count('great');
  const praise = star !== undefined ? `Your ${pos[star + 1].san.replace(/[+#]/, '')} on ${at(star)} was ${GRADES[grades[star]].name.toLowerCase()}.`
    : fine >= 3 ? `You found the best move ${fine} times.`
    : own.filter(i => ['excellent', 'good'].includes(grades[i])).length >= 5 ? 'Most of your moves were solid.' : '';

  const big = [...g.drills].sort((a, b) => b.loss - a.loss)[0];
  const next = !g.drills.length ? 'No big mistakes to look at. Step through and enjoy it.'
    : g.drills.length === 1 ? `There is one moment to look at: ${at(big.ply)}.`
    : `Start with ${at(big.ply)}, the biggest of your ${g.drills.length} slips.`;
  return [story, praise, next].filter(Boolean).join(' ');
}

