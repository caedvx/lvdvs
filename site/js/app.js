import { Chess } from '../vendor/chess.js';
import { Board } from './board.js';
import { browserEngine, winChance } from './engine.js';
import { Maia, RATINGS, pickMove } from './maia.js';
import { NAME, THEMES, VALUE, explainMistake, hintFor, side, toMove } from './coach.js';
import { analyseGame, evaluate, isBigMistake, loss, makeDrill, paceText, positions, readGame, spent, splitPgn } from './study.js';
import { readLink } from './intake.js';
import { GAPS, load, nextDrill, save, schedule } from './store.js';

const $ = s => document.querySelector(s);
const panel = $('#panel');
const store = load();
const engine = browserEngine();
const maia = new Maia();
const board = new Board($('#board'), uci => modes[mode].move?.(uci));
const seed = (await fetch('private/seed.json').then(r => (r.ok ? r.json() : [])).catch(() => [])).reverse();
const wait = ms => new Promise(r => setTimeout(r, ms));
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
let mode = 'play';
if (!store.player && seed[0]) store.player = seed[0].me === 'w' ? seed[0].white : seed[0].black;

await Promise.all(['w', 'b'].flatMap(c => [...'KQRBNP'].map(p => {
  const img = new Image();
  img.src = `vendor/pieces/${c}${p}.svg`;
  return img.decode().catch(() => {});
})));

const allGames = () => [...store.games, ...seed.filter(g => !store.games.some(x => x.id === g.id))];
const allDrills = () => {
  const seen = new Set();
  return [...allGames().flatMap(g => g.drills), ...store.drills].filter(d => !seen.has(d.id) && seen.add(d.id));
};

function keep() {
  store.games = store.games.slice(0, 60);
  save(store);
  const now = Date.now();
  const due = allDrills().filter(d => !(store.progress[d.id]?.due > now)).length;
  $('#due').textContent = due || '';
}

function bar(whiteChance) {
  const el = $('#bar');
  el.classList.toggle('off', whiteChance == null);
  el.classList.toggle('flip', board.flipped);
  if (whiteChance == null) return;
  el.firstChild.style.transform = `scaleY(${whiteChance / 100})`;
  el.setAttribute('aria-label', `White's win chance ${Math.round(whiteChance)}%`);
  el.title = `White ${Math.round(whiteChance)}%`;
}
const whiteOf = (fen, e) => winChance(fen.split(' ')[1] === 'w' ? e.cp : -e.cp);

function coach({ tag = '', tone = '', title, text = [], buttons = [] }) {
  return `<div class="coach"><h2>${esc(title)}</h2>${tag ? `<div class="tag ${tone}">${esc(tag)}</div>` : ''}
    ${text.filter(Boolean).map((t, i) => `<p${i ? ' class="key"' : ''}>${esc(t)}</p>`).join('')}
    <div class="row">${buttons.map(([act, label, kind = '']) => `<button class="btn ${kind}" data-act="${act}">${label}</button>`).join('')}</div></div>`;
}

function moveList(sans, at, slips = new Set()) {
  if (!sans.length) return '<p class="quiet">Moves appear here.</p>';
  let out = '<div class="moves">';
  sans.forEach((san, i) => {
    if (i % 2 === 0) out += `<span>${i / 2 + 1}</span>`;
    out += `<button data-ply="${i + 1}" class="${slips.has(i) ? 'slip' : ''}"${at === i + 1 ? ' aria-current="true"' : ''}>${esc(san)}</button>`;
  });
  return out + '</div>';
}

const START = { p: 8, n: 2, b: 2, r: 2, q: 1 };

function taken(fen, me) {
  const placed = fen.split(' ')[0];
  const count = (c, t) => placed.split(c === 'w' ? t.toUpperCase() : t).length - 1;
  const total = c => Object.keys(START).reduce((s, t) => s + VALUE[t] * count(c, t), 0);
  const foe = me === 'w' ? 'b' : 'w';
  const lead = total(me) - total(foe);
  const row = (label, c, ahead) => {
    const lost = Object.keys(START).flatMap(t => Array(Math.max(0, START[t] - count(c, t))).fill(t));
    return `<div><span>${label}</span><b>${lost.map(t => `<img src="vendor/pieces/${c}${t.toUpperCase()}.svg" alt="${NAME[t]}">`).join('') || '<em>None</em>'}</b><strong>${ahead > 0 ? `+${ahead}` : ''}</strong></div>`;
  };
  return `<div class="taken">${row('You took', foe, lead)}${row('They took', me, -lead)}</div>`;
}

function draw(html) {
  const focus = document.activeElement?.closest('#panel') && (document.activeElement.dataset.act ?? null);
  const top = panel.querySelector('.scroll')?.scrollTop ?? 0;
  panel.innerHTML = html;
  if (focus) panel.querySelector(`[data-act="${focus}"]`)?.focus();
  const scroll = panel.querySelector('.scroll');
  if (scroll) {
    scroll.scrollTop = top;
    const now = scroll.querySelector('[aria-current]');
    if (now) {
      const a = now.getBoundingClientRect(), b = scroll.getBoundingClientRect();
      if (a.bottom > b.bottom) scroll.scrollTop += a.bottom - b.bottom + 12;
      if (a.top < b.top) scroll.scrollTop -= b.top - a.top + 12;
    }
  }
}

const ladder = (hint, step) => [step >= 1 && hint.focusText, step >= 2 && hint.answer];
const focusMarks = (hint, step, kind) => (step >= 1 ? Object.fromEntries(hint.focus.map(s => [s, kind])) : {});

/* Play */
const play = {
  game: null,
  run: 0,

  enter() {
    if (this.game) { board.flip(this.game.me === 'b'); this.show(); } else this.setup();
  },

  setup() {
    this.game = null;
    this.run++;
    board.flip(store.color === 'b');
    board.set(new Chess().fen());
    bar(50);
    this.drawSetup();
  },

  drawSetup() {
    const colors = [['w', 'White'], ['b', 'Black'], ['r', 'Random']];
    draw(`<div class="setup"><h2>New game</h2>
      <div class="field"><b>Your side</b><div class="seg">${colors.map(([c, l]) => `<button data-act="color" data-color="${c}" aria-pressed="${store.color === c}">${l}</button>`).join('')}</div></div>
      <div class="field"><div class="big"><b id="rl">Opponent rating</b><strong class="num" id="rating">${store.rating}</strong></div>
        <input type="range" id="range" aria-labelledby="rl" min="${RATINGS[0]}" max="${RATINGS.at(-1)}" step="100" value="${store.rating}">
        <div class="axis ends"><span>${RATINGS[0]}</span><span>${RATINGS.at(-1)}</span></div>
        <p class="quiet">Plays the moves real people at this rating play, mistakes included. New to chess? Start at 600.</p></div>
      <label class="switch"><b>Stop me before big mistakes</b><input type="checkbox" id="stop" ${store.stop ? 'checked' : ''}><span class="quiet">Your move is held and the coach asks a question.</span></label>
      ${this.habits()}
      <div class="push"><button class="btn main wide" data-act="start">Start game</button></div></div>`);
  },

  habits() {
    const list = allGames().flatMap(g => g.drills);
    if (!list.length) return `<div class="field habits"><b>Bring your games</b><p class="quiet">Your chess.com name fetches your latest games and turns their mistakes into drills.</p>
      <form class="name"><input id="player" aria-label="Your chess.com name" placeholder="chess.com name" value="${esc(store.player)}" autocomplete="off" spellcheck="false"><button class="btn">${esc(review.busy ?? 'Get my games')}</button></form>
      ${review.error ? `<p class="quiet">${esc(review.error)}</p>` : ''}</div>`;
    const rows = Object.entries(THEMES).map(([k, label]) => [k, label, list.filter(d => d.theme === k).length]).filter(r => r[2]).sort((a, b) => b[2] - a[2]);
    return `<div class="field habits"><b>Your ${list.length} big mistakes in ${allGames().length} games</b><div class="themes">${rows.map(([k, label, n]) =>
      `<button data-act="drill" data-theme="${k}" title="Drill these"><b>${label}</b><span>${n}</span><div class="meter amber"><i style="width:${(n / rows[0][2]) * 100}%"></i></div></button>`).join('')}</div></div>`;
  },

  start() {
    const me = store.color === 'r' ? (Math.random() < 0.5 ? 'w' : 'b') : store.color;
    this.game = { me, chess: new Chess(), ucis: [], sans: [], fens: [new Chess().fen()], view: 0, evals: [], held: [], slips: new Set(), rating: store.rating, state: 'user', step: 0 };
    board.flip(me === 'b');
    this.turn();
  },

  // Runs after every position change: whose move is it?
  turn() {
    const g = this.game;
    const run = ++this.run;
    g.view = g.ucis.length;
    g.step = 0;
    g.mistake = g.hint = g.threat = null;
    g.note = null;
    if (g.chess.isGameOver()) return this.finish();
    const mine = g.chess.turn() === g.me;
    g.state = mine ? 'user' : 'foe';
    this.show();
    if (mine) {
      const at = g.ucis.length;
      g.before = g.evals[at] ? Promise.resolve(g.evals[at]) : evaluate(engine, g.chess.fen(), { movetime: 500 });
      g.before.then(e => {
        g.evals[at] = e;
        if (run === this.run && mode === 'play') bar(whiteOf(g.fens[at], e));
      });
    } else this.foe(run);
  },

  async foe(run) {
    const g = this.game;
    try {
      const [odds] = await Promise.all([maia.odds(g.chess.fen(), g.rating, g.rating), wait(g.ucis.length < 2 ? 500 : 700 + Math.random() * 700)]);
      if (run !== this.run) return;
      this.commit(pickMove(odds));
    } catch (e) {
      if (run !== this.run) return;
      g.state = 'broken';
      g.error = e.message;
      this.show();
    }
  },

  commit(uci) {
    const g = this.game;
    const m = g.chess.move(toMove(uci));
    g.ucis.push(uci);
    g.sans.push(m.san);
    g.fens.push(m.after);
    this.turn();
  },

  async move(uci) {
    const g = this.game;
    if (!g || !['user', 'held'].includes(g.state)) return;
    const run = ++this.run;
    const fen = g.chess.fen(), at = g.ucis.length;
    const next = new Chess(fen);
    next.move(toMove(uci));
    if (!store.stop) return this.commit(uci);
    g.state = 'checking';
    board.set(next.fen(), { last: uci });
    const before = await g.before;
    if (run !== this.run) return;
    const after = uci === before.pv[0] ? null : await evaluate(engine, next.fen(), { movetime: 300 });
    if (run !== this.run) return;
    if (after && isBigMistake(uci, before, after, next.fen())) {
      g.state = 'held';
      g.step = 0;
      g.tried = uci;
      g.mistake = explainMistake(fen, uci, before, after);
      g.loss = Math.round(loss(before, after));
      if (!g.held.some(d => d.ply === at)) g.held.push(makeDrill(fen, uci, before, after, { ply: at, last: g.ucis.at(-1) ?? null, against: `Maia ${g.rating}`, date: today() }));
      this.show();
      return;
    }
    if (after) g.evals[at + 1] = after;
    this.commit(uci);
  },

  show() {
    const g = this.game;
    const live = g.view === g.ucis.length;
    const fen = g.fens[g.view];
    const last = g.ucis[g.view - 1] ?? null;
    let marks = {}, arrows = [];
    if (live && g.state === 'held') {
      marks = { [g.tried.slice(2, 4)]: 'danger', ...focusMarks(g.mistake, g.step, g.mistake.focus[0] === g.mistake.best.slice(0, 2) ? 'look' : 'danger') };
      if (g.step >= 2) arrows = [g.mistake.reply && { uci: g.mistake.reply, kind: 'danger' }, { uci: g.mistake.best, kind: 'good' }].filter(Boolean);
    } else if (live && g.hint) {
      marks = focusMarks(g.hint, g.step, 'look');
      if (g.step >= 2) arrows = [{ uci: g.hint.best, kind: 'good' }];
    } else if (live && g.threat) arrows = g.threat.uci ? [{ uci: g.threat.uci, kind: 'danger' }] : [];
    if (mode !== 'play') return;
    if (g.state !== 'checking' || !live) board.set(fen, { last, active: live && ['user', 'held'].includes(g.state), marks, arrows });
    const e = g.evals[g.view];
    if (e) bar(whiteOf(fen, e));
    const over = g.state === 'over';
    draw(`${coach(this.message(live))}
      ${taken(fen, g.me)}
      <div class="scroll">${moveList(g.sans, g.view, g.slips)}</div>
      <div class="foot"><button class="btn plain" data-act="back" ${g.ucis.length < (g.me === 'w' ? 1 : 2) || over ? 'disabled' : ''}>Take back</button>
        <button class="btn plain" data-act="flip">Flip board</button>
        ${over ? '' : '<button class="btn plain" data-act="resign">Resign</button>'}</div>`);
  },

  message(live) {
    const g = this.game;
    const foe = `Opponent, ${g.rating}`;
    if (!live) return { tag: `Looking back at move ${Math.ceil(g.view / 2) || 1}`, title: g.view ? g.sans[g.view - 1] : 'Start position', buttons: [['latest', 'Back to the game', 'main']] };
    if (g.state === 'broken') return { tag: 'Opponent stopped', tone: 'danger', title: 'The opponent did not answer.', text: [`${g.error} Reload the page if trying again does not help.`], buttons: [['again', 'Try again', 'main']] };
    if (g.state === 'over') return { title: `${g.reason}. ${g.won ? 'You won.' : g.won === false ? (g.reason === 'You resigned' ? '' : 'You lost.') : 'Draw.'}`,
      text: [g.analysed ?? (g.progress != null ? `Reviewing your moves, ${g.progress}%` : ''), g.nextRating ? `Next opponent: ${g.nextRating}.` : ''],
      buttons: [...(g.reviewId ? [['review', 'Review game', 'main']] : []), ['new', 'New game', g.reviewId ? '' : 'main']] };
    if (g.state === 'held') return { tag: g.loss >= 1 ? `${g.mistake.played} drops your win chance by ${g.loss} points` : `${g.mistake.played} gives something away`, tone: 'danger', title: g.mistake.question, text: [...ladder(g.mistake, g.step), g.step >= 2 && 'Now try another move on the board.'],
      buttons: [...(g.step < 2 ? [['step', g.step ? 'Show the answer' : 'Give me a hint', 'main']] : []), ['anyway', `Play ${esc(g.mistake.played)} anyway`, 'plain']] };
    if (g.state === 'foe' || g.state === 'checking') return { tag: foe, title: g.state === 'foe' ? 'Thinking' : 'Your move is in.', text: [] };
    if (g.hint) return { tag: 'Hint', title: g.hint.question, text: ladder(g.hint, g.step), buttons: g.step < 2 ? [['step', g.step ? 'Show the answer' : 'Give me more', 'main']] : [] };
    if (g.threat) return { tag: 'Their plan', tone: g.threat.uci ? 'danger' : '', title: g.threat.title, text: [g.threat.text], buttons: [['hint', 'Hint'], ['clear', 'Got it', 'main']] };
    const played = g.sans.at(-1);
    return { tag: foe, title: played ? `${side(g.me === 'w' ? 'b' : 'w')} played ${played}.` : 'You start.',
      text: ['Before you move: what is free, and what of yours is hanging?'], buttons: [['hint', 'Hint', 'main'], ...(played ? [['threat', 'What do they want?']] : [])] };
  },

  async hint() {
    const g = this.game, run = this.run;
    const before = await g.before;
    if (run !== this.run) return;
    g.threat = null;
    g.hint = hintFor(g.chess.fen(), before);
    g.step = 0;
    this.show();
  },

  // Gives the opponent a free move to see what they are aiming at.
  async threat() {
    const g = this.game, run = this.run;
    g.hint = null;
    const foe = side(g.me === 'w' ? 'b' : 'w');
    if (g.chess.inCheck()) {
      g.threat = { title: 'You are in check.', text: 'Answer that first: move the king, block, or take the attacker.' };
      return this.show();
    }
    const f = g.chess.fen().split(' ');
    f[1] = f[1] === 'w' ? 'b' : 'w';
    f[3] = '-';
    const passed = f.join(' ');
    const [now, then] = await Promise.all([g.before, evaluate(engine, passed, { movetime: 400 })]);
    if (run !== this.run) return;
    const hint = then.pv?.length ? hintFor(passed, then) : null;
    const serious = hint && then.cp + now.cp > 120 && (hint.theme !== 'position');
    g.threat = serious
      ? { uci: hint.best, title: `${foe} would like to play ${hint.san}.`, text: 'The arrow shows it. Does your next move deal with it, or make a bigger threat?' }
      : { title: 'No big threat right now.', text: `If you passed, ${foe} would win nothing at once. Use the time to improve a piece.` };
    this.show();
  },

  finish(resigned = false) {
    const g = this.game;
    this.run++;
    const c = g.chess;
    g.state = 'over';
    g.won = resigned ? false : c.isCheckmate() ? c.turn() !== g.me : null;
    g.reason = resigned ? 'You resigned' : c.isCheckmate() ? 'Checkmate' : c.isStalemate() ? 'Stalemate' : c.isThreefoldRepetition() ? 'Same position three times' : c.isInsufficientMaterial() ? 'Not enough pieces to mate' : 'Fifty moves without progress';
    const step = g.won ? 100 : g.won === false ? -100 : 0;
    const next = Math.max(RATINGS[0], Math.min(RATINGS.at(-1), g.rating + step));
    if (g.ucis.length >= 20 && next !== g.rating) { store.rating = next; g.nextRating = next; }
    keep();
    this.show();
    if (g.ucis.length >= 6) this.analyse(g);
  },

  async analyse(g) {
    const won = g.won === null ? '1/2-1/2' : g.won === (g.me === 'w') ? '1-0' : '0-1';
    const names = [store.player, `Maia ${g.rating}`];
    if (g.me === 'b') names.reverse();
    const result = await analyseGame(engine, { id: `lvdvs ${Date.now()}`, white: names[0], black: names[1], date: today(), result: won, me: g.me, start: g.fens[0], moves: g.ucis },
      { movetime: 80, recheck: 400, stopped: () => this.game !== g, onProgress: p => {
        const n = Math.round(p * 100);
        if (n === g.progress) return;
        g.progress = n;
        const line = mode === 'play' && this.game === g && g.view === g.ucis.length && panel.querySelector('.coach p');
        if (line) line.textContent = `Reviewing your moves, ${n}%`;
      } });
    if (!result) return;
    result.caught = g.held.filter(h => h.played !== g.ucis[h.ply]).length;
    store.games.unshift(result);
    store.drills = [...g.held.filter(h => !result.drills.some(d => d.id === h.id)), ...store.drills].slice(0, 300);
    g.slips = new Set(result.drills.map(d => d.ply));
    g.reviewId = result.id;
    const n = result.drills.length;
    g.analysed = `${n ? `${n} big mistake${n > 1 ? 's' : ''}` : 'No big mistakes'} in the game${result.caught ? `, ${result.caught} more avoided after a warning` : ''}. ${n + result.caught ? 'They are now in Drills.' : ''}`;
    keep();
    if (mode === 'play' && this.game === g) this.show();
  },

  act(name, el) {
    const g = this.game;
    const acts = {
      color: () => { store.color = el.dataset.color; keep(); board.flip(store.color === 'b'); this.drawSetup(); panel.querySelector(`[data-color=${store.color}]`).focus(); },
      start: () => this.start(),
      drill: () => { drills.theme = el.dataset.theme; drills.now = null; go('drills'); },
      new: () => this.setup(),
      step: () => { g.step++; this.show(); },
      anyway: () => { this.run++; this.commit(g.tried); },
      hint: () => this.hint(),
      threat: () => this.threat(),
      clear: () => { g.threat = null; this.show(); },
      flip: () => { board.flip(); const e = g.evals[g.view]; bar(e ? whiteOf(g.fens[g.view], e) : null); },
      latest: () => this.browse(g.ucis.length),
      again: () => this.turn(),
      resign: () => this.finish(true),
      review: () => { review.pick(g.reviewId); go('review'); },
      back: () => {
        const mine = i => i % 2 === (g.me === 'w' ? 0 : 1);
        let to = g.ucis.length - 1;
        while (to >= 0 && !mine(to)) to--;
        if (to < 0) return;
        for (let i = g.ucis.length; i > to; i--) g.chess.undo();
        g.ucis.length = g.sans.length = to;
        g.fens.length = to + 1;
        g.evals.length = Math.min(g.evals.length, to + 1);
        this.turn();
      },
    };
    acts[name]?.();
  },

  browse(ply) {
    if (!this.game) return;
    this.game.view = Math.max(0, Math.min(this.game.ucis.length, ply));
    this.show();
  },
  arrow(d) { if (this.game) this.browse(this.game.view + d); },
};

/* Drills */
const drills = {
  theme: null,
  recent: [],
  now: null,

  enter() {
    if (this.now) { board.flip(this.me() === 'b'); this.show(); } else this.next();
  },
  me() { return this.now.fen.split(' ')[1]; },

  next() {
    const d = nextDrill(allDrills(), store.progress, { theme: this.theme, recent: this.recent });
    this.now = d;
    this.state = 'ask';
    this.step = 0;
    this.clean = true;
    this.hint = d && hintFor(d.fen, d.before);
    this.reply = null;
    if (!d) return this.show();
    this.recent.push(d.id);
    board.flip(this.me() === 'b');
    this.show();
  },

  record(clean) {
    if (this.recorded === this.now) return;
    this.recorded = this.now;
    store.progress[this.now.id] = schedule(store.progress[this.now.id], clean);
    keep();
  },

  async move(uci) {
    const d = this.now;
    if (!d || !['ask', 'wrong'].includes(this.state)) return;
    const next = new Chess(d.fen);
    const m = next.move(toMove(uci));
    this.state = 'checking';
    board.set(next.fen(), { last: uci });
    const after = uci === d.before.pv[0] ? { cp: -d.before.cp, mate: d.before.mate && -d.before.mate, pv: [] } : await evaluate(engine, next.fen(), { movetime: 500 });
    if (this.now !== d || this.state !== 'checking') return;
    const good = uci === d.before.pv[0] || (loss(d.before, after) < 7 && !isBigMistake(uci, d.before, after, next.fen()));
    const slower = good && this.hint.theme === 'mate' && !next.isCheckmate() && !(after.mate < 0);
    this.tried = { uci, san: m.san, fen: next.fen(), best: uci === d.before.pv[0], slower };
    if (good) {
      this.state = 'right';
      this.record(this.clean);
    } else {
      this.state = 'wrong';
      this.clean = false;
      this.record(false);
      this.why = explainMistake(d.fen, uci, d.before, after);
      this.why.loss = Math.round(loss(d.before, after));
      this.reply = this.why.reply;
    }
    if (mode === 'drills') this.show();
  },

  show() {
    const d = this.now;
    if (mode !== 'drills') return;
    const list = this.themes();
    if (!d) {
      board.set(new Chess().fen());
      bar(null);
      const soon = Math.min(...allDrills().filter(x => !this.theme || x.theme === this.theme).map(x => store.progress[x.id]?.due ?? Infinity));
      draw(coach({ title: 'Nothing left to drill here.', text: [Number.isFinite(soon) ? `Next one comes back ${new Date(soon).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}.` : 'Play a game and its mistakes show up here.'], buttons: this.theme ? [['every', 'Drill all types', 'main']] : [['play', 'Play a game', 'main']] }) + list);
      return;
    }
    const who = side(this.me());
    const from = `From your game against ${d.against}, move ${Math.floor(d.ply / 2) + 1}`;
    let info, marks = {}, arrows = [], fen = d.fen, last = d.last, active = false;
    if (this.state === 'right') {
      fen = this.tried.fen; last = this.tried.uci;
      marks = { [last.slice(2, 4)]: 'good' };
      const own = this.tried.best ? this.hint.answer : this.tried.slower ? `${this.tried.san} keeps you winning, but there was a checkmate. ${this.hint.answer}` : `${this.tried.san} is good too. ${this.hint.answer}`;
      info = { tag: this.clean ? 'Correct' : 'Correct this time', tone: 'good', title: `${this.tried.san} works.`,
        text: [own, `In the game you played ${d.playedSan}. ${this.clean ? `Back in ${GAPS[store.progress[d.id].box]} day${GAPS[store.progress[d.id].box] > 1 ? 's' : ''} to check it stuck.` : 'It returns soon. Solve it first try to mark it solved.'}`], buttons: [['next', 'Next position', 'main']] };
    } else if (this.state === 'shown') {
      arrows = [{ uci: d.before.pv[0], kind: 'good' }];
      info = { tag: 'Answer', title: this.hint.san, text: [this.hint.answer, `In the game you played ${d.playedSan}.`], buttons: [['next', 'Next position', 'main']] };
    } else if (this.state === 'wrong') {
      active = true;
      marks = this.step ? focusMarks(this.hint, 1, 'look') : { [this.tried.uci.slice(2, 4)]: 'danger' };
      if (!this.step && this.reply) arrows = [{ uci: this.reply, kind: 'danger' }];
      info = { tag: `${this.tried.san} loses ${this.why.loss} points of win chance`, tone: 'danger', title: 'Not this one. Try again.',
        text: [this.reply ? `The arrow shows ${side(this.me() === 'w' ? 'b' : 'w')}'s reply.` : '', this.step ? this.hint.focusText : ''], buttons: [this.step ? ['solve', 'Show the answer', 'main'] : ['step', 'Give me a hint', 'main'], ['next', 'Skip', 'plain']] };
    } else {
      active = this.state === 'ask';
      marks = focusMarks(this.hint, this.step - 1, 'look');
      info = { tag: from, title: `${who} to move. Find a better move than you did.`, text: [this.step >= 1 && this.hint.question, this.step >= 2 && this.hint.focusText],
        buttons: [this.step < 2 ? ['step', this.step ? 'Give me more' : 'Give me a hint', 'main'] : ['solve', 'Show the answer', 'main'], ['next', 'Skip', 'plain']] };
    }
    if (this.state !== 'checking') board.set(fen, { last, active, marks, arrows });
    bar(whiteOf(d.fen, d.before));
    draw(coach(info) + list);
  },

  themes() {
    const list = allDrills();
    const row = (key, label) => {
      const mine = key ? list.filter(d => d.theme === key) : list;
      if (!mine.length) return '';
      const solid = mine.filter(d => (store.progress[d.id]?.box ?? 0) >= 1).length;
      return `<button data-act="theme" data-theme="${key ?? ''}" aria-pressed="${this.theme === key}"><b>${label}</b><span>${solid} of ${mine.length} solved</span><div class="meter"><i style="width:${(solid / mine.length) * 100}%"></i></div></button>`;
    };
    return `<div class="scroll"><div class="head"><h3>What to drill</h3></div><div class="themes">${row(null, 'All types')}${Object.entries(THEMES).sort(([a], [b]) => list.filter(d => d.theme === b).length - list.filter(d => d.theme === a).length).map(([k, l]) => row(k, l)).join('')}</div></div>`;
  },

  act(name, el) {
    const acts = {
      step: () => { this.step++; if (this.state === 'ask' && this.step >= 2) this.clean = false; this.show(); },
      solve: () => { this.clean = false; this.record(false); this.state = 'shown'; this.show(); },
      next: () => this.next(),
      theme: () => { this.theme = el.dataset.theme || null; this.next(); panel.querySelector(`[data-theme="${this.theme ?? ''}"]`)?.focus(); },
      every: () => { this.theme = null; this.next(); },
      play: () => go('play'),
    };
    acts[name]?.();
  },
};

/* Review */
const review = {
  id: null,
  ply: 0,
  run: 0,

  // Opens a game right away and fills in the analysis when it is ready.
  async open(game) {
    this.notice = null;
    const same = allGames().find(g => g.id === game.id && g.me === game.me);
    if (same) { this.pick(same.id); go('review'); return true; }
    const run = ++this.run;
    this.id = game.id;
    this.data = { ...game, pos: positions(game), drills: [], chance: null };
    this.moments = [];
    this.ply = 0;
    this.error = null;
    go('review');
    const done = await analyseGame(engine, game, { movetime: 80, recheck: 400, stopped: () => run !== this.run, onProgress: p => {
      this.data.progress = Math.round(p * 100);
      const el = mode === 'review' && $('#working');
      if (el) el.textContent = `Finding the key moments, ${this.data.progress}%`;
    } });
    if (!done) return false;
    store.games = [done, ...store.games.filter(g => g.id !== done.id)];
    keep();
    if (this.id === game.id) { this.data = null; if (mode === 'review') this.enter(); }
    return true;
  },

  fail(message) {
    this.notice = message;
    go('review');
  },

  pick(id) {
    if (id !== this.id) this.run++;
    this.notice = null;
    this.id = id;
    this.data = null;
    this.error = null;
  },

  enter() {
    const games = allGames();
    if (!games.length) return this.show();
    if (!this.data) {
      const g = games.find(x => x.id === this.id) ?? games.find(x => x.drills.length) ?? games[0];
      this.id = g.id;
      this.data = { ...g, pos: positions(g) };
      this.moments = [...g.drills].sort((a, b) => b.loss - a.loss).slice(0, 3).sort((a, b) => a.ply - b.ply);
      this.ply = this.moments[0]?.ply ?? g.moves.length;
    }
    board.flip(this.data.me === 'b');
    this.show();
  },

  show() {
    if (mode !== 'review') return;
    const g = this.data;
    const io = `<div class="foot"><button class="btn" data-act="import">${this.busy ? esc(this.busy) : 'Import file'}</button><button class="btn plain" data-act="save">Save progress</button></div>`;
    if (this.notice) {
      board.set(new Chess().fen());
      bar(null);
      return draw(coach({ title: 'That game could not be opened.', tag: this.notice, tone: 'danger', text: ['Try the link again, or import the game as a PGN file.'], buttons: allGames().length ? [['dismiss', 'Show my games', 'main']] : [] }) + '<div class="scroll"></div>' + io);
    }
    if (!g) return draw(coach({ title: 'No games yet.', text: ['Play one, or import your chess.com games.'] }) + '<div class="scroll"></div>' + io);
    const at = g.pos[this.ply];
    const moment = this.moments.find(m => m.ply === this.ply);
    const why = moment && explainMistake(moment.fen, moment.played, moment.before, moment.after);
    board.set(at.fen, { last: this.ply ? g.moves[this.ply - 1] : null,
      marks: {}, arrows: moment ? [{ uci: moment.played, kind: 'danger' }, { uci: moment.before.pv[0], kind: 'good' }] : [] });
    bar(g.chance ? g.chance[this.ply] : null);
    const mine = (g.chance ?? g.pos.map(() => 50)).map(w => (g.me === 'w' ? w : 100 - w));
    const n = Math.max(1, mine.length - 1);
    const xy = mine.map((v, i) => `${((i / n) * 380).toFixed(1)},${(104 - v).toFixed(1)}`);
    const label = (name, elo) => `${esc(name)}${elo ? ` <b>${elo}</b>` : ''}`;
    const about = `<p class="about">${label(g.white, g.whiteElo)} against ${label(g.black, g.blackElo)}${paceText(g.timeControl) ? `, ${paceText(g.timeControl)}` : ''}</p>`;
    const list = allGames();
    const names = (list.some(x => x.id === g.id) ? list : [g, ...list]).map(x => {
      const won = x.result === '1/2-1/2' ? 'draw' : !/^[01]-[01]$/.test(x.result) ? 'no result' : (x.result === '1-0') === (x.me === 'w') ? 'won' : 'lost';
      return `<option value="${esc(x.id)}" ${x.id === g.id ? 'selected' : ''}>${esc(x.me === 'w' ? x.black : x.white)}, ${won}, ${esc(x.date)}</option>`;
    }).join('');
    const slips = new Set(g.drills.map(d => d.ply));
    draw(`<div class="pad"><select id="games" aria-label="Game">${names}</select>${about}
      ${g.chance ? '' : `<p id="working" class="working" role="status">Finding the key moments, ${g.progress ?? 0}%</p></div><div hidden>`}<h3>Your win chance</h3><div class="graph-wrap"><svg class="graph" viewBox="0 0 380 108" preserveAspectRatio="none" role="img" aria-label="Your win chance through the game">
        <path class="area" d="M0,104L${xy.join('L')}L380,104Z"/><line class="mid" x1="0" x2="380" y1="54" y2="54"/><path class="line" d="M${xy.join('L')}"/></svg>
        <u style="left:${(this.ply / n) * 100}%"></u>${this.moments.map(m => `<i style="left:${(m.ply / n) * 100}%;top:${104 - mine[m.ply]}px"></i>`).join('')}</div>
      <div class="axis"><span>Start</span><span>Move ${Math.ceil(g.moves.length / 2)}</span></div>
      <div class="moments">${this.moments.map(m => {
        const w = m === moment ? why : null;
        return `<button data-act="moment" data-ply="${m.ply}" aria-pressed="${m === moment}"><b>Move ${Math.floor(m.ply / 2) + 1}, ${esc(m.playedSan)}</b><span>${m.loss >= 1 ? `−${m.loss} points` : ''}</span>${w ? `<small>${esc(w.answer)}${spent(g, m.ply) == null ? '' : ` You spent ${spent(g, m.ply) < 10 ? spent(g, m.ply).toFixed(1) : Math.round(spent(g, m.ply))} s on this move.`}</small>` : ''}</button>`;
      }).join('') || '<p class="quiet">No big mistakes in this game.</p>'}</div>
      ${this.error ? `<p class="quiet">${esc(this.error)}</p>` : ''}</div>
      <div class="scroll">${moveList(g.pos.slice(1).map(p => p.san), moment ? this.ply + 1 : this.ply, slips)}</div>${io}`);
  },

  async load(file) {
    if (this.busy) return;
    const text = await file.text();
    if (/^\s*\{/.test(text)) return this.restore(text);
    await this.add(splitPgn(text));
  },

  async fetchGames(name) {
    if (this.busy) return;
    if (!/^[\w-]{2,30}$/.test(name)) { this.error = 'That is not a chess.com name.'; return modes[mode].enter(); }
    store.player = name;
    keep();
    this.busy = 'Fetching';
    modes[mode].enter();
    let pgns = [];
    try {
      const base = `https://api.chess.com/pub/player/${name.toLowerCase()}/games/archives`;
      const r = await fetch(base);
      if (r.status === 404) throw new Error(`chess.com has no player called ${name}.`);
      if (!r.ok) throw new Error('chess.com did not answer. Try again in a minute.');
      const months = (await r.json()).archives.slice(-6).reverse();
      for (const url of months) {
        if (pgns.length >= 20 || !url.startsWith('https://api.chess.com/')) break;
        const { games } = await (await fetch(url)).json();
        pgns.push(...games.filter(g => g.rules === 'chess' && g.pgn).reverse().map(g => g.pgn));
      }
      if (!pgns.length) throw new Error(`${name} has no finished games yet.`);
    } catch (e) {
      this.busy = null;
      this.error = e instanceof TypeError ? 'chess.com could not be reached.' : e.message;
      return modes[mode].enter();
    }
    this.busy = null;
    await this.add(pgns.slice(0, 20).reverse());
  },

  restore(text) {
    try {
      const d = JSON.parse(text);
      if (d.app !== 'lvdvs' || !Array.isArray(d.games) || !Array.isArray(d.drills)) throw new Error();
      const good = d.games.filter(g => { try { return positions(g).length === g.chance.length && Array.isArray(g.drills); } catch { return false; } });
      const have = new Set(store.games.map(g => g.id));
      store.games.push(...good.filter(g => !have.has(g.id)));
      store.drills = [...store.drills, ...d.drills.filter(x => x?.fen && x.before?.pv && x.after)].slice(0, 300);
      store.progress = { ...d.progress, ...store.progress };
      store.player ||= String(d.player ?? '');
      keep();
      this.pick(store.games[0]?.id);
      this.error = `${good.length} games and your drill progress are here now.`;
    } catch {
      this.error = 'That file is not an LVDVS progress file.';
    }
    if (mode === 'review') this.enter();
  },

  save() {
    const data = JSON.stringify({ app: 'lvdvs', player: store.player, rating: store.rating, progress: store.progress, drills: store.drills, games: allGames() });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
    a.download = 'lvdvs-progress.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  },

  async add(pgns) {
    this.error = null;
    const known = new Set(allGames().map(g => g.id));
    let bad = 0, other = 0, old = 0;
    const list = pgns.flatMap(p => {
      try {
        const g = readGame(p, store.player);
        if (!g.moves.length) { bad++; return []; }
        if (!g.me) { other++; return []; }
        if (known.has(g.id)) { old++; return []; }
        return [g];
      } catch { bad++; return []; }
    });
    let done = 0;
    for (const g of list) {
      const r = await analyseGame(engine, g, { movetime: 80, recheck: 400, onProgress: p => {
        this.busy = `Analysing ${done + 1} of ${list.length}, ${Math.round(p * 100)}%`;
        const b = panel.querySelector(mode === 'review' ? '[data-act=import]' : '.name button');
        if (b) b.textContent = this.busy;
      } });
      store.games.unshift(r);
      done++;
      keep();
    }
    this.busy = null;
    const parts = [done && `${done} new game${done > 1 ? 's' : ''} added.`, old && `${old} already here.`, other && `${other} without the player ${store.player}.`, bad && `${bad} could not be read.`].filter(Boolean);
    if (done) this.pick(store.games[0].id);
    this.error = parts.join(' ') || 'No games found in that file.';
    if (mode === 'review' || (mode === 'play' && !play.game)) modes[mode].enter();
  },

  act(name, el) {
    if (name === 'dismiss') { this.notice = null; this.enter(); }
    if (name === 'save') this.save();
    if (name === 'moment') { this.ply = Number(el.dataset.ply); this.show(); }
    if (name === 'import') $('#file').click();
  },
  browse(ply) { if (this.data) { this.ply = Math.max(0, Math.min(this.data.moves.length, ply)); this.show(); } },
  arrow(d) { this.browse(this.ply + d); },
};

const modes = { play, drills, review };
const today = () => new Date().toLocaleDateString('sv-SE');

function go(to) {
  mode = to;
  document.querySelectorAll('[role=tab]').forEach(t => {
    t.setAttribute('aria-selected', t.dataset.mode === to);
    t.tabIndex = t.dataset.mode === to ? 0 : -1;
  });
  modes[to].enter();
}

$('.tabs').addEventListener('click', e => { const t = e.target.closest('[data-mode]'); if (t) go(t.dataset.mode); });
panel.addEventListener('click', e => {
  const b = e.target.closest('[data-act], [data-ply]');
  if (b?.dataset.act) modes[mode].act(b.dataset.act, b);
  else if (b) modes[mode].browse?.(Number(b.dataset.ply));
  const graph = e.target.closest('.graph');
  if (graph) {
    const r = graph.getBoundingClientRect();
    review.browse(Math.round(((e.clientX - r.left) / r.width) * review.data.moves.length));
  }
});
panel.addEventListener('input', e => {
  if (e.target.id === 'range') { store.rating = Number(e.target.value); $('#rating').textContent = store.rating; keep(); }
  if (e.target.id === 'stop') { store.stop = e.target.checked; keep(); }
  if (e.target.id === 'games') { review.pick(e.target.value); review.enter(); $('#games').focus(); }
});
panel.addEventListener('submit', e => { e.preventDefault(); review.fetchGames($('#player').value.trim()); });
$('#file').addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; if (f) review.load(f); });
addEventListener('keydown', e => {
  if (e.ctrlKey || e.metaKey || e.altKey || e.target.matches('input, select')) return;
  if (e.target.matches('[role=tab]') && e.key.startsWith('Arrow')) {
    const names = Object.keys(modes);
    go(names[(names.indexOf(mode) + (e.key === 'ArrowRight' ? 1 : names.length - 1)) % names.length]);
    $(`#tab-${mode}`).focus();
    return;
  }
  if (e.key === 'ArrowLeft') modes[mode].arrow?.(-1);
  else if (e.key === 'ArrowRight') modes[mode].arrow?.(1);
  else if (e.key === 'h') (panel.querySelector('[data-act=step], [data-act=solve]') ?? panel.querySelector('[data-act=hint]'))?.click();
  else if (e.key === 'n') panel.querySelector('[data-act=next]')?.click();
});
engine.failed.then(() => draw(coach({ tag: 'Engine stopped', tone: 'danger', title: 'The chess engine could not start.', text: ['Start the app with ./lvdvs instead of opening the file directly, then reload.'] })));

keep();
async function openLink() {
  const link = readLink(location.hash, store.player);
  if (!link) return false;
  if (link.error) { review.fail(link.error); return true; }
  const hash = location.hash;
  review.open(link.game).then(done => { if (done && location.hash === hash) history.replaceState(null, '', '/review'); });
  return true;
}
addEventListener('hashchange', openLink);
if (!(await openLink())) go(location.pathname === '/review' ? 'review' : 'play');
if (new URLSearchParams(location.search).has('debug')) window.lvdvs = { play, drills, review, store, board, maia, engine };
