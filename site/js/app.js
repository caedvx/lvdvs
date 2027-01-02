import { Chess } from '../vendor/chess.js';
import { Board } from './board.js';
import { browserEngine, winChance } from './engine.js';
import { LEVELS, Maia, maiaRating, pickMove } from './maia.js';
import { LOOKS, pieceSrc, setLook } from './look.js';
import { betterLine, describe, makeLesson, material, shouldHave } from './lesson.js';
import { mapToFen, placementToMap, problem, tidyFen } from './setup.js';
import { FREE, explainGame, explainMove, freeLeft, quota } from './tutor.js';
import { GRADES, gradeIcon, gradeMove, readOpening, unpack } from './grade.js';
import { HABITS, habitOf, habitsIn, tally } from './habits.js';
import { comment, greet, repeated, say } from './talk.js';
import { costOf, money, newRun } from './costs.js';
import { AiPanel } from './ai-panel.js';
import { offerExtension } from './get-extension.js';
import { askFacts, readTalk, talk, turnFacts } from './teach.js';
import { Walk } from './walk.js';
import { NAME, THEMES, VALUE, explainMistake, hintFor, loose, side, toMove } from './coach.js';
import { analyseGame, evaluate, gradeGame, isBigMistake, loss, makeDrill, paceText, positions, readGame, spent, thrown } from './study.js';
import { readLink } from './intake.js';
import { GAPS, arrange, load, nextDrill, save, schedule } from './store.js';
import { anchorFrom, convert, track } from './rating.js';
import { LevelPanel, span } from './level.js';
import { Session, following, nextLesson, pickYours } from './learn.js';
import { find, isLine, notThis } from './structure.js';
import * as sync from './sync.js';
import { SyncPanel } from './sync-panel.js';

const $ = s => document.querySelector(s);
const panel = $('#panel');
const store = load();
const engine = browserEngine();
const maia = new Maia(() => play.loading());
const board = new Board($('#board'), uci => modes[mode].move?.(uci));
// Only the server on this computer has private files. Everywhere else, visitors bring their own games and key.
const atHome = ['127.0.0.1', 'localhost'].includes(location.hostname);
const seed = (atHome ? await fetch('private/seed.json').then(r => (r.ok ? r.json() : [])).catch(() => []) : []).map((g, i) => ({ ...g, added: g.added ?? i + 1 })).reverse();
const localKey = (atHome ? await fetch('private/openrouter.key').then(r => (r.ok ? r.text() : '')).catch(() => '') : '').trim();
const apiKey = () => store.key || (/^sk-or-[\w-]+$/.test(localKey) ? localKey : '');
// Coached games are for members, and for the copy on this computer.
const member = () => !!store.member || (atHome && !!apiKey());
const book = fetch('data/openings.json').then(r => (r.ok ? r.json() : null)).catch(() => null);
const wait = ms => new Promise(r => setTimeout(r, ms));
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
let mode = 'play';
if (!store.player && seed[0]) store.player = seed[0].me === 'w' ? seed[0].white : seed[0].black;

const asked = new URLSearchParams(location.search).get('look');
if (asked in LOOKS) store.look = asked;
await setLook(store.look);

const allGames = () => [...store.games, ...seed.filter(g => !store.games.some(x => x.id === g.id))];
const allDrills = () => {
  const seen = new Set();
  return [...allGames().flatMap(g => g.drills), ...store.drills].filter(d => !seen.has(d.id) && seen.add(d.id));
};

// The player's level. chess.com's own number counts only for the name it was read from.
const anchored = () => !!store.anchor && store.anchor.name === store.player.toLowerCase();
const level = () => track(allGames(), anchored() ? store.anchor : null);
async function readAnchor() {
  const name = store.player.toLowerCase();
  if (!/^[\w-]{2,30}$/.test(name)) return false;
  const r = await fetch(`https://api.chess.com/pub/player/${name}/stats`).catch(() => null);
  const found = r?.ok ? anchorFrom(await r.json().catch(() => null)) : null;
  if (!found || name !== store.player.toLowerCase()) return false;
  store.anchor = { ...found, name, read: Date.now() };
  save(store);
  if (mode === 'play' && !play.game && !play.custom) play.drawSetup();
  return true;
}
// The opponent is as strong as the player, until the player picks another one.
function follow() {
  const t = store.auto && level();
  if (!t?.settled) return false;
  store.elo = Math.max(LEVELS[0], Math.min(LEVELS.at(-1), Math.round(t.r / 100) * 100));
  return true;
}

// The player's habits, worst first, and the one the coach is working on.
let habitList = { of: null, rows: [] };
function habits() {
  const games = allGames().filter(g => g.me);
  const of = games.map(g => g.id).join();
  if (habitList.of !== of) habitList = { of, rows: tally(games) };
  return habitList.rows;
}
const habitNow = () => habits().find(h => h.key === store.habit) ?? habits()[0] ?? null;
const TREND = { gone: 'Not once in your last 5 games.', better: 'Less often in your last 5 games.', worse: 'More often in your last 5 games.' };
const times = n => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`);
const gradesOf = g => unpack(g?.grades, g?.moves?.length);

const shared = sync.client({
  read: () => sync.pack({ ...store, games: allGames() }),
  write: ({ settings, ...data }) => {
    const before = { ...store };
    Object.assign(store, data, settings);
    if (!save(store)) { Object.assign(store, before); return false; }
    settled = settingsNow();
    return true;
  },
});
const settingsNow = () => JSON.stringify(sync.pack(store).settings);
let settled = settingsNow(), soon = null;

function keep() {
  if (settingsNow() !== settled) { settled = settingsNow(); store.set = Date.now(); }
  const { notes } = arrange({ games: allGames(), notes: store.notes, drills: [] });
  store.notes = notes;
  store.games = arrange({ games: store.games, notes: {}, drills: [] }).games;
  store.drills = store.drills.slice(0, 300);
  save(store);
  if (shared.state()) {
    shared.touch();
    clearTimeout(soon);
    soon = setTimeout(syncNow, 4000);
  }
  count();
}

function count() {
  const now = Date.now();
  const due = allDrills().filter(d => !(store.progress[d.id]?.due > now)).length;
  $('#due').textContent = due || '';
}

async function syncNow() {
  clearTimeout(soon);
  const changed = await shared.now().catch(() => false);
  if (changed) refresh();
  syncPanel.draw();
}

// What came from another device shows where nobody is in the middle of something.
async function refresh() {
  count();
  if (LOOKS[store.look] && document.documentElement.dataset.look !== store.look) { await setLook(store.look); board.restyle(); }
  if (panel.contains(document.activeElement) && document.activeElement.matches('input:not([type=range], [type=checkbox])')) return;
  if (mode === 'play' && !play.game && !play.custom) play.setup();
  if (mode === 'review' && !review.writing && !review.busy) review.enter();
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

// Before the first move: what usually goes wrong, so there is something to watch for.
function watchList() {
  const h = habitNow();
  if (!h) return '<p class="quiet">Moves appear here.</p>';
  return `<h3>Your habit to fix</h3><p class="habit-name">${h.name}</p><p class="quiet">${h.fix}</p>${strip(h)}`;
}

// One bar per game, oldest first.
const strip = h => {
  const per = h.per.slice(-24), top = Math.max(...per);
  return `<div class="strip" role="img" aria-label="${times(h.total)} in ${h.per.length} games">${per.map(n => `<i class="${n ? '' : 'none'}" style="height:${n ? 30 + (n / top) * 70 : 10}%"></i>`).join('')}</div><p class="quiet strip-note">${h.total} in ${h.per.length} games${h.trend ? `. ${TREND[h.trend]}` : ', newest on the right.'}</p>`;
};

const LOUD = ['brilliant', 'great', 'inaccuracy', 'mistake', 'miss', 'blunder'];

function moveList(sans, at, slips = new Set(), start = FIRST, grades = null) {
  if (!sans.length) return watchList();
  const [, turn, , , , full] = start.split(' ');
  const skip = turn === 'b' ? 1 : 0;
  let out = `<div class="moves">${skip ? `<span>${full}</span><u>…</u>` : ''}`;
  sans.forEach((san, i) => {
    if ((i + skip) % 2 === 0) out += `<span>${Number(full) + (i + skip) / 2}</span>`;
    const k = grades?.[i];
    out += `<button data-ply="${i + 1}" class="${!k && slips.has(i) ? 'slip' : ''}"${at === i + 1 ? ' aria-current="true"' : ''}${k ? ` aria-label="${esc(san)}, ${GRADES[k].name}"` : ''}>${k ? gradeIcon(k) : ''}<b${LOUD.includes(k) ? ` style="color:${GRADES[k].color}"` : ''}>${esc(san)}</b></button>`;
  });
  return out + '</div>';
}

const FIRST = new Chess().fen();
const moveNo = fen => fen.split(' ')[5];
const KINDS = [...'pnbrq'];

function taken(fen, me, start = FIRST) {
  const count = (f, c, t) => f.split(' ')[0].split(c === 'w' ? t.toUpperCase() : t).length - 1;
  const foe = me === 'w' ? 'b' : 'w';
  const lead = material(fen, me);
  const row = (label, c, ahead) => {
    const lost = KINDS.flatMap(t => Array(Math.max(0, count(start, c, t) - count(fen, c, t))).fill(t));
    return `<div><span>${label}</span><b>${lost.map(t => `<img src="${pieceSrc(c + t.toUpperCase())}" alt="${NAME[t]}">`).join('') || '<em>None</em>'}</b><strong>${ahead > 0 ? `+${ahead}` : ''}</strong></div>`;
  };
  return `<div class="taken">${row('You took', foe, lead)}${row('They took', me, -lead)}</div>`;
}

// `at` names what is shown. When it changes, reading starts at the top again.
let shown = '';
function draw(html, at = '') {
  const focus = document.activeElement?.closest('#panel') && (document.activeElement.dataset.act ?? null);
  const tops = [...panel.querySelectorAll('.scroll')].map(s => s.scrollTop);
  const more = panel.querySelector('details.more')?.open;
  panel.innerHTML = html;
  if (focus) panel.querySelector(`[data-act="${focus}"]`)?.focus();
  if (more && panel.querySelector('details.more')) panel.querySelector('details.more').open = true;
  panel.querySelectorAll('.scroll').forEach((scroll, i) => {
    const list = scroll.matches('.list');
    scroll.scrollTop = at !== shown && !list ? 0 : tops[i] ?? 0;
    const step = scroll.querySelector('.steps [aria-current]');
    if (scroll.querySelector('.steps') && !step) scroll.scrollTop = 0;
    const now = step ?? (scroll.querySelector('.steps') ? null : scroll.querySelector('[aria-current]'));
    if (now) {
      const a = now.getBoundingClientRect(), b = scroll.getBoundingClientRect();
      if (a.bottom > b.bottom - 28) scroll.scrollTop += a.bottom - b.bottom + 28;
      if (a.top < b.top) scroll.scrollTop -= b.top - a.top + 12;
    }
  });
  shown = at;
}

const ladder = (hint, step) => [step >= 1 && hint.focusText, step >= 2 && hint.answer];
const focusMarks = (hint, step, kind) => (step >= 1 ? Object.fromEntries(hint.focus.map(s => [s, kind])) : {});

const walk = new Walk(() => modes[mode].show());

// Puts the picked step of a lesson on the board. False when no step is picked.
function showStep() {
  const v = walk.view;
  if (!v) return false;
  board.set(v.fen, v);
  return true;
}

const lessonLines = (lesson, names = ['What happens', 'Better']) => [{ name: `${names[0]}: ${lesson.played[0].san}`, tone: 'danger', steps: lesson.played }, { name: `${names[1]}: ${lesson.better[0].san}`, tone: 'good', steps: lesson.better }];
const remember = lesson => `<p class="rule"><b>Remember</b> ${esc(lesson.rule)}</p>`;
const rule = (lesson, drill) => {
  const h = drill && habits().find(x => x.key === habitOf(drill));
  return `${remember(lesson)}${h?.total > 1 ? `<p class="rule more"><b>Your habit</b> ${h.name}, ${times(h.total)} in ${h.per.length} games.</p>` : ''}`;
};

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
    if (this.custom) this.edit(); else this.drawSetup();
  },

  level() {
    const t = level();
    if (!t) return '';
    const c = convert('rapid', t.r, t.rd);
    return `<div class="field"><div class="big"><b>Your level, chess.com rapid</b><strong class="mine">${c.value}</strong></div>
      <p class="quiet">${t.settled ? `Likely ${span(c)}.` : 'Still finding your level.'} <button class="link" data-act="level">Lichess and other ratings</button></p></div>`;
  },

  drawSetup() {
    const match = follow(), rated = store.rated;
    maia.kept().then(kept => { this.kept = kept; const line = $('#first'); if (line) line.hidden = kept; });
    const colors = [['w', 'White'], ['b', 'Black'], ['r', 'Random']];
    const coached = member() && store.coached && !rated;
    const left = this.games == null ? '' : this.games ? ` About ${this.games} coached game${this.games === 1 ? '' : 's'} left this month.` : ' This month\'s games are used up, so for now only the built-in coach talks. New ones come on the 1st.';
    const kind = rated ? 'rated' : coached ? 'coached' : 'practice';
    const kinds = [['practice', 'Practice'], ...(member() ? [['coached', 'Coached']] : []), ['rated', 'Rated']];
    const set = [store.stop ? 'stops big mistakes' : 'no warnings', { off: 'no feedback', grades: 'grades moves', ai: 'grades moves with AI' }[store.live]];
    draw(`<div class="setup"><h2 class="caps">New game</h2>
      ${this.level()}
      <div class="field"><b>Your side</b><div class="seg">${colors.map(([c, l]) => `<button data-act="color" data-color="${c}" aria-pressed="${store.color === c}">${l}</button>`).join('')}</div></div>
      <div class="field"><div class="big"><b id="rl">Opponent, chess.com rating</b><strong class="num" id="rating">${store.elo}</strong></div>
        <input type="range" id="range" aria-labelledby="rl" min="${LEVELS[0]}" max="${LEVELS.at(-1)}" step="100" value="${store.elo}">
        <p class="quiet">Plays like people with this rating.${match ? ' Starts near your level.' : !store.auto && level()?.settled ? ' <button class="link" data-act="auto">Follow my level</button>' : ''}<span id="first" ${this.kept === false ? '' : 'hidden'}><br>The first game downloads about 50 MB.</span></p></div>
      <div class="field"><b>Game</b><div class="seg">${kinds.map(([k, l]) => `<button data-act="kind" data-kind="${k}" aria-pressed="${kind === k}">${l}</button>`).join('')}</div>
        <p class="quiet">${{ rated: 'Changes your level. No help and no take backs.', coached: `The coach talks you through every move, stops big mistakes and answers your questions.${left}`, practice: 'With hints and warnings. Does not change your level.' }[kind]}</p></div>
      <details class="more"><summary><b>Options</b><span class="quiet">${coached || rated ? 'Board' : `Coach ${set.join(', ')}`}</span></summary>
        ${coached || rated ? '' : `<label class="switch"><b>Stop me before big mistakes</b><input type="checkbox" id="stop" ${store.stop ? 'checked' : ''}><span class="quiet">Your move is held and the coach asks a question.</span></label>
        <div class="field"><b>Live feedback</b><div class="seg">${[['off', 'Off'], ['grades', 'Grades'], ['ai', 'Grades and AI']].map(([k, l]) => `<button data-act="live" data-live="${k}" aria-pressed="${store.live === k}">${l}</button>`).join('')}</div>
        ${store.live === 'ai' ? `<p class="quiet">${apiKey() ? 'AI comments on your slips and best finds.' : 'AI comments need your own key. Until you <button class="link" data-act="ai">add one</button> you get grades.'}</p>` : ''}</div>`}
        <div class="field"><b>Board</b><div class="seg">${Object.entries(LOOKS).map(([k, l]) => `<button data-act="look" data-look="${k}" aria-pressed="${document.documentElement.dataset.look === k}">${l}</button>`).join('')}</div></div>
      </details>
      ${this.habits()}
      </div><div class="foot"><button class="btn plain" data-act="${this.parked ? 'resume' : 'edit'}">${this.parked ? 'Unfinished game' : 'Set up a position'}</button><button class="btn main" data-act="start">Start game</button></div>`);
  },

  habits() {
    const list = allGames().flatMap(g => g.drills);
    if (!list.length) return `<div class="field habits"><b>Bring your games</b><p class="quiet">Your chess.com name fetches your latest games and turns their mistakes into drills.</p>
      ${review.form()}</div>`;
    const now = habitNow();
    if (!now) return '';
    const row = h => `<button data-act="habit" data-habit="${h.key}" aria-pressed="${h === now}"><b>${h.name}</b><span>${h.total}</span></button>`;
    if (this.choosing) return `<div class="field habits"><b>Pick the habit to work on, costliest first</b><div class="themes">${habits().map(row).join('')}</div></div>`;
    return `<div class="field habits"><div class="head"><b>Your habit to fix</b>${habits().length > 1 ? '<button class="link" data-act="choose">Change</button>' : ''}</div>
      <div class="focus"><p class="habit-name">${now.name}</p><p>${now.fix}</p>${strip(now)}${now.kinds.length ? '<button class="btn small" data-act="practise">Practise it in Drills</button>' : ''}</div></div>`;
  },

  // The board editor behind "Any position".
  edit() {
    const c = this.custom ??= { map: placementToMap(FIRST), turn: 'w', me: 'w', pen: 'wP' };
    c.fen = mapToFen(c.map, c.turn);
    c.error ??= null;
    const wrong = problem(c.fen);
    board.flip(c.me === 'b');
    board.arrangeFree(c.map, sq => {
      const piece = c.pen && (c.pen[0] === 'w' ? c.pen[1] : c.pen[1].toLowerCase());
      if (!piece || c.map[sq] === piece) delete c.map[sq]; else c.map[sq] = piece;
      c.error = null;
      this.edit();
    });
    bar(null);
    const pens = col => [...'KQRBNP'].map(p => `<button data-act="pen" data-pen="${col}${p}" aria-pressed="${c.pen === col + p}" aria-label="${side(col)} ${NAME[p.toLowerCase()]}"><img src="${pieceSrc(col + p)}" alt=""></button>`).join('');
    const two = (act, now) => [['w', 'White'], ['b', 'Black']].map(([v, l]) => `<button data-act="${act}" data-v="${v}" aria-pressed="${now === v}">${l}</button>`).join('');
    draw(`<div class="setup"><div><h2 class="caps">Set up a position</h2><p class="quiet">Pick a piece, then click squares. Click again to remove.</p></div>
      <div class="pens">${pens('w')}${pens('b')}</div>
      <div class="row"><button class="btn plain" data-act="pen" data-pen="" aria-pressed="${!c.pen}">Eraser</button><button class="btn plain" data-act="empty">Kings only</button><button class="btn plain" data-act="fill">Full set</button></div>
      <div class="field"><b>Who moves first</b><div class="seg">${two('turn', c.turn)}</div></div>
      <div class="field"><b>Your side</b><div class="seg">${two('me', c.me)}</div></div>
      <div class="field"><b><label for="fen">Or paste a position (FEN)</label></b><input id="fen" class="text" value="${esc(c.fen)}" spellcheck="false" autocomplete="off"><p class="quiet ${c.error || wrong ? 'warn' : ''}" role="status">${esc(c.error ?? wrong ?? `You play against ${store.rating}. Your rating does not change.`)}</p></div>
      </div><div class="foot"><button class="btn plain" data-act="normal">Normal game</button><button class="btn main" data-act="begin" ${wrong ? 'disabled' : ''}>Play this position</button></div>`);
  },

  paste(text) {
    const c = this.custom, fen = tidyFen(text), wrong = problem(fen);
    if (wrong) c.error = wrong;
    else Object.assign(c, { map: placementToMap(fen), turn: fen.split(' ')[1], error: null });
    this.edit();
  },

  start() {
    this.begin(FIRST, store.color === 'r' ? (Math.random() < 0.5 ? 'w' : 'b') : store.color);
  },

  // Starts from any position. `from` remembers where to go back to.
  begin(fen, me, from = null) {
    if (this.game && this.game.state !== 'over' && this.game.ucis.length && !this.game.from) this.parked = this.game;
    this.game = { me, chess: new Chess(fen), ucis: [], sans: [], fens: [fen], view: 0, evals: [], jobs: [], grades: [], notes: {}, held: [], slips: new Set(), rated: store.rated && fen === FIRST && !from, coached: member() && store.coached && !(store.rated && fen === FIRST && !from), chat: [], rating: store.elo, state: 'user', step: 0, custom: fen !== FIRST, from };
    walk.close();
    maia.load();
    if (mode !== 'play') { mode = 'play'; markTabs(); }
    board.flip(me === 'b');
    this.turn();
  },

  // The opponent comes down once, about 50 MB. You can move while it does.
  fetching() {
    if (maia.ready || maia.part == null) return '';
    const n = Math.round(maia.part * 100);
    return `<div class="fetching"><b id="fetching">${n < 100 ? `Loading your opponent, ${n}%` : 'Starting your opponent'}</b><div class="meter" role="progressbar" aria-label="Opponent download" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${n}"><i style="width:${n}%"></i></div><p class="quiet">Only the first game needs this. ${this.game.state === 'foe' ? 'Your move is in, the answer comes right after.' : 'You can already make your move.'}</p></div>`;
  },
  loading() {
    if (mode !== 'play' || !this.game) return;
    const line = $('#fetching');
    if (!line || maia.part == null) return this.show(true);
    const n = Math.round(maia.part * 100), meter = line.nextElementSibling;
    line.textContent = n < 100 ? `Loading your opponent, ${n}%` : 'Starting your opponent';
    meter.setAttribute('aria-valuenow', n);
    meter.firstChild.style.width = `${n}%`;
  },

  // Runs after every position change: whose move is it?
  turn() {
    const g = this.game;
    const run = ++this.run;
    g.view = g.ucis.length;
    g.step = 0;
    g.mistake = g.lesson = g.hint = g.threat = null;
    walk.close();
    g.note = null;
    if (g.chess.isGameOver()) return this.finish();
    const mine = g.chess.turn() === g.me;
    g.state = mine ? 'user' : 'foe';
    this.show();
    if (mine) {
      const at = g.ucis.length;
      g.before = this.evalAt(g, at, 500);
      g.before.then(e => {
        g.evals[at] = e;
        if (run === this.run && mode === 'play' && !g.rated) bar(whiteOf(g.fens[at], e));
      });
      if (g.coached) this.teach(run);
    } else this.foe(run);
  },

  async foe(run) {
    const g = this.game;
    try {
      const [odds] = await Promise.all([maia.odds(g.chess.fen(), maiaRating(g.rating), maiaRating(g.rating)), wait(g.ucis.length < 2 ? 500 : 700 + Math.random() * 700)]);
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
    const i = g.ucis.length - 1;
    if (g.coached) g.chat.push({ i });
    if (g.coached || (store.live !== 'off' && !g.rated)) (g.graded ??= [])[i] = Promise.resolve().then(() => this.grade(g, i));
    this.turn();
  },

  evalAt(g, i, movetime = 250) {
    return (g.jobs[i] ??= g.evals[i] ? Promise.resolve(g.evals[i]) : evaluate(engine, g.fens[i], { movetime }));
  },

  // Grades a move of the running game, then lets the coach say something about yours.
  async grade(g, i) {
    const uci = g.ucis[i], fens = g.fens.slice(i, i + 2);
    const same = () => this.game === g && g.fens[i + 1] === fens[1] && g.ucis[i] === uci;
    const before = await this.evalAt(g, i), after = await this.evalAt(g, i + 1);
    if (!same()) return;
    const known = await book;
    const inBook = known && g.fens[0] === FIRST && readOpening(g.fens.slice(0, i + 2).map(fen => ({ fen })), known).count > i;
    const best = uci === before.pv?.[0];
    const second = best && !inBook && Math.abs(before.cp) < 3000 ? (await engine.search(fens[0], { movetime: 120, multipv: 2 })).lines[1]?.cp ?? null : null;
    if (!same()) return;
    const mine = fens[0].split(' ')[1] === g.me;
    const k = inBook ? 'book' : gradeMove({ fen: fens[0], uci, before, after, second, last: g.ucis[i - 1] ?? null,
      gift: i && g.evals[i - 1] ? loss(g.evals[i - 1], before) : 0, slip: isBigMistake(uci, before, after, fens[1]), thrown: thrown(uci, before, after, fens[1]) });
    g.evals[i] ??= before;
    g.evals[i + 1] ??= after;
    g.grades[i] = k;
    if (mine) {
      const weak = ['inaccuracy', 'mistake', 'miss', 'blunder'].includes(k);
      const lesson = weak ? makeLesson(fens[0], uci, before, after) : null;
      const n = g.grades.slice(0, i).filter((x, j) => x === k && g.fens[j].split(' ')[1] === g.me).length;
      const text = comment(k, true, n, [weak ? lesson.why : k === 'forced' ? '' : describe(fens[0], uci, g.me).text]);
      g.said = { i, k, san: g.sans[i], text };
      if (store.live === 'ai' && apiKey() && (weak || k === 'good' || GRADES[k].key)) this.comment(g, i, before, after, lesson, same);
    }
    this.graded(g);
  },

  graded(g) {
    if (mode !== 'play' || this.game !== g) return;
    this.show(true);
    if (!walk.step && g.state !== 'checking') board.setGrade(g.grades[g.view - 1] ?? null);
  },

  async comment(g, i, before, after, lesson, same) {
    const said = g.said;
    g.bill ??= newRun(() => store.costs);
    said.wait = true;
    const h = lesson && habits().find(x => x.kinds.includes(lesson.kind) && x.total > 1);
    try {
      const answer = await explainMove(apiKey(), { start: g.fens[0], moves: g.ucis.slice(0, i + 1), me: g.me }, i, before, after,
        { grade: GRADES[said.k].name, habit: h ? `${h.name}, ${h.total} times in ${h.per.length} games. ${h.fix}` : null }, usd => { g.bill.add(usd); keep(); });
      if (answer && same()) { said.text = g.notes[i] = answer.text; g.by = answer.by; }
    } catch (e) {
      said.fault = e.broke ? 'Live AI comments need credit on your OpenRouter key.' : e.message;
    }
    said.wait = false;
    this.graded(g);
  },

  // What the coach says about your last move. It stays while the opponent answers.
  feedback(g) {
    const s = g.said;
    if (store.live === 'off' || !s || g.state === 'held') return '';
    return `<div class="remark">${gradeIcon(s.k)}<p><b>${esc(s.san)}</b> <em style="color:${GRADES[s.k].color}">${GRADES[s.k].name}</em> ${esc(s.text)}${s.fault ? ` <span>${esc(s.fault)}</span>` : ''}</p></div>`;
  },

  async move(uci) {
    const g = this.game;
    if (!g || !['user', 'held'].includes(g.state)) return;
    const run = ++this.run;
    const fen = g.chess.fen(), at = g.ucis.length;
    const next = new Chess(fen);
    next.move(toMove(uci));
    if (g.rated || (!store.stop && !g.coached)) return this.commit(uci);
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
      g.lesson = makeLesson(fen, uci, before, after);
      g.habit = habits().find(h => h.kinds.includes(g.lesson.kind) && h.total > 1) ?? null;
      walk.close();
      g.loss = Math.round(loss(before, after));
      if (g.coached) this.tell(`Wait, I have put ${g.mistake.played} on hold. ${g.mistake.question}`);
      if (!g.held.some(d => d.ply === at)) g.held.push(makeDrill(fen, uci, before, after, { ply: at, last: g.ucis.at(-1) ?? null, against: `Maia ${g.rating}`, date: today() }));
      this.show();
      return;
    }
    if (after) g.evals[at + 1] = after;
    this.commit(uci);
  },

  // `panelOnly` leaves the board alone, so a piece in your hand stays there.
  show(panelOnly = false) {
    const g = this.game;
    const live = g.view === g.ucis.length;
    const fen = g.fens[g.view];
    const last = g.ucis[g.view - 1] ?? null;
    if (mode !== 'play') return;
    const chatting = g.coached && g.state !== 'over' && g.state !== 'broken';
    const taught = !chatting && live && g.step >= 2 && (g.state === 'held' || g.hint);
    if (taught) walk.open(g.state === 'held' ? `${fen} ${g.tried}` : `${fen} hint`, g.state === 'held' ? lessonLines(g.lesson, ['Your move', 'Better']) : [{ name: `Why ${g.hint.san}`, tone: 'good', steps: g.hint.line }]);
    let marks = {}, arrows = [];
    if (live && g.state === 'held') {
      marks = { [g.tried.slice(2, 4)]: 'danger', ...focusMarks(g.mistake, g.step, g.mistake.focus[0] === g.mistake.best.slice(0, 2) ? 'look' : 'danger') };
      if (g.step >= 2) arrows = walk.line || chatting ? [{ uci: g.mistake.best, kind: 'good' }] : g.mistake.reply ? [{ uci: g.mistake.reply, kind: 'danger' }] : [];
    } else if (live && g.hint) {
      marks = focusMarks(g.hint, g.step, 'look');
      if (g.step >= 2) arrows = [{ uci: g.hint.best, kind: 'good' }];
    } else if (live && g.threat) arrows = g.threat.uci ? [{ uci: g.threat.uci, kind: 'danger' }] : [];
    const stepping = taught && (panelOnly ? !!walk.step : showStep());
    if (!panelOnly && !stepping && (g.state !== 'checking' || !live)) board.set(fen, { last, active: live && ['user', 'held'].includes(g.state), marks, arrows, grade: g.state === 'held' ? null : g.grades[g.view - 1] ?? null });
    const e = g.evals[g.view];
    const over = g.state === 'over';
    if (g.rated && !over) bar(null); else if (e) bar(whiteOf(fen, e));
    if (chatting) return this.showChat(g, live);
    draw(`${over ? '' : this.fetching()}${coach(this.message(live))}${live ? this.feedback(g) : ''}
      ${taught ? `<div class="scroll">${walk.html(esc)}${g.state === 'held' ? rule(g.lesson, g.held.find(d => d.ply === g.ucis.length)) : ''}</div>` : `${taken(fen, g.me, g.fens[0])}
      <div class="scroll">${moveList(g.sans, g.view, g.slips, g.fens[0], (over && gradesOf(allGames().find(x => x.id === g.reviewId))) || g.grades)}</div>`}
      <div class="foot">${g.rated ? '' : `<button class="btn plain" data-act="back" ${!this.canUndo() || over ? 'disabled' : ''}>Take back</button>`}
        <button class="btn plain" data-act="flip">Flip board</button>
        ${over ? '' : '<button class="btn plain" data-act="resign">Resign</button>'}</div>`);
  },

  // Index of your last move, or -1.
  lastMine() {
    const g = this.game;
    return g.fens.slice(0, g.ucis.length).findLastIndex(f => f.split(' ')[1] === g.me);
  },
  canUndo() { return this.lastMine() >= 0; },

  message(live) {
    const g = this.game;
    const foe = `${g.rated ? 'Rated game, opponent' : 'Opponent,'} ${g.rating}`;
    if (!live) return { tag: `Looking back at move ${moveNo(g.fens[Math.max(0, g.view - 1)])}`, title: g.view ? g.sans[g.view - 1] : 'Start position', text: [g.view ? describe(g.fens[g.view - 1], g.ucis[g.view - 1], g.me).text : ''], buttons: [['latest', 'Back to the game', 'main']] };
    if (g.state === 'broken') return { tag: 'Opponent stopped', tone: 'danger', title: 'The opponent did not answer.', text: [`${g.error} Reload the page if trying again does not help.`], buttons: [['again', 'Try again', 'main']] };
    if (g.state === 'over') return { title: `${g.reason}. ${g.won ? 'You won.' : g.won === false ? (g.reason === 'You resigned' ? '' : 'You lost.') : 'Draw.'}`,
      text: [g.analysed ?? (g.progress != null ? `Reviewing your moves, ${g.progress}%` : ''), g.habitLine, g.levelLine, g.nextRating ? `Next opponent: ${g.nextRating}.` : ''],
      buttons: [...(g.reviewId ? [['review', 'Review game', 'main']] : []), ...(g.custom ? [['retry', 'Same position again', g.reviewId ? '' : 'main']] : []), ...(g.from ? [['source', `Back to ${{ drills: 'Drills', learn: 'Learn' }[g.from.mode] ?? 'Review'}`, 'plain']] : []), ['new', 'New game', g.reviewId || g.custom ? 'plain' : 'main']] };
    if (g.state === 'held') return { tag: g.loss >= 10 ? `${g.mistake.played} drops your win chance by ${g.loss} points` : `${g.mistake.played} gives something away`, tone: 'danger', title: g.step >= 2 ? g.lesson.why : g.mistake.question, text: g.step >= 2 ? [walk.step ? '' : 'Click through the moves below, then try another one on the board.'] : [...ladder(g.mistake, g.step), g.habit && `Your habit again: ${g.habit.name.toLowerCase()}.`],
      buttons: [...(g.step < 2 ? [['step', g.step ? 'Show the answer' : 'Give me a hint', 'main']] : []), ['anyway', `Play ${esc(g.mistake.played)} anyway`, 'plain']] };
    if (g.state === 'foe' || g.state === 'checking') return { tag: foe, title: g.state === 'foe' ? (maia.ready ? 'Thinking' : 'Your opponent is on the way.') : 'Your move is in.', text: [] };
    if (g.hint) return { tag: 'Hint', title: g.step >= 2 ? g.hint.answer : g.hint.question, text: g.step >= 2 ? [] : ladder(g.hint, g.step), buttons: g.step < 2 ? [['step', g.step ? 'Show the answer' : 'Give me more', 'main']] : [] };
    if (g.threat) return { tag: 'Their plan', tone: g.threat.uci ? 'danger' : '', title: g.threat.title, text: [g.threat.text], buttons: [['hint', 'Hint'], ['clear', 'Got it', 'main']] };
    const played = g.sans.at(-1);
    return { tag: foe, title: played ? `${side(g.me === 'w' ? 'b' : 'w')} played ${played}.` : 'You start.',
      text: [!played && g.from?.goal, played ? describe(g.fens.at(-2), g.ucis.at(-1), g.me, { prev: g.ucis.length > 1 ? g.chess.history({ verbose: true }).at(-2) : null }).text : '', g.rated ? '' : this.check()], buttons: g.rated ? [] : [['hint', 'Hint', 'main'], ...(played ? [['threat', 'What do they want?']] : [])] };
  },

  // The question to ask before every move. It follows the habit the coach is working on.
  check() {
    const g = this.game;
    if (g.from?.rule) return g.from.rule;
    const canCastle = new RegExp(g.me === 'w' ? '[KQ]' : '[kq]').test(g.chess.fen().split(' ')[2]);
    const h = [habitNow(), ...habits()].find(x => x && (x.key !== 'castle' || canCastle) && (x.key !== 'ignored' || g.ucis.length));
    return h ? `Before you move: ${h.ask[0].toLowerCase()}${h.ask.slice(1)}` : 'Before you move: what is free, and what of yours is hanging?';
  },

  async hint() {
    const g = this.game, run = this.run;
    if (g.coached) return this.pointer();
    const before = await g.before;
    if (run !== this.run) return;
    g.threat = null;
    g.hint = { ...hintFor(g.chess.fen(), before), line: betterLine(g.chess.fen(), before) };
    g.step = 0;
    this.show();
  },

  /* Coached game */
  tell(text, extra = {}) { this.game.chat.push({ coach: true, text, ...extra }); },

  // One talk with the language model. The line waits in the chat until the answer is there.
  async speak(kind, build, run) {
    const g = this.game, line = { coach: true, wait: true };
    g.chat.push(line);
    if (g.silent) return { line, said: null };
    this.show(true);
    g.bill ??= newRun(() => store.costs);
    const at = g.ucis.length;
    const current = () => this.game === g && g.ucis.length === at && (run == null || run === this.run);
    const said = g.chat.filter(m => m.text && !m.wait).slice(-7);
    if (kind === 'ask') said.pop();
    try {
      const facts = await build();
      if (!current()) throw 0;
      const text = await talk(kind, facts, said.map(m => ({ you: !m.coach, text: m.text.slice(0, 600) })), { key: atHome ? apiKey() : null, code: store.member, onCost: usd => { g.bill.add(usd); keep(); } });
      if (current()) return { line, said: readTalk(kind, text, facts, g) };
    } catch (e) {
      if (e?.used) { g.silent = true; this.games = 0; }
      if (current()) return { line, said: null, fault: e?.message };
    }
    g.chat = g.chat.filter(m => m !== line);
    return null;
  },

  // Your turn: a word on your last move, then what to look at now.
  async teach(run) {
    const g = this.game, n = g.ucis.length, own = n - 2;
    if (g.taught === n) return;
    g.taught = n;
    if (!n) { this.tell('You start. Put a pawn in the centre, then bring out your knights and bishops. Ask me anything on the way.'); return this.show(true); }
    if (g.back) { g.back = false; this.tell('Taken back. Look again before you move: what does each move leave behind?'); return this.show(true); }
    // The habit comes up now and then, when something really hangs.
    const remind = n - (g.reminded ?? -20) >= 10 && loose(g.chess.fen(), g.me).length > 0;
    if (remind) g.reminded = n;
    const got = await this.speak('turn', async () => {
      if (own >= 0) await g.graded?.[own];
      await g.before;
      return turnFacts(engine, g, { grade: g.grades[own] ?? null, before: g.evals[own], after: g.evals[own + 1], habit: remind ? habitNow() : null });
    }, run);
    if (!got) return;
    const { line, said, fault } = got;
    line.wait = false;
    // Without the language model the built-in coach goes on.
    line.text = said ? [said.last, said.now].filter(Boolean).join('\n') : [own >= 0 && g.said?.i === own && g.said.text, describe(g.fens[n - 1], g.ucis[n - 1], g.me).text, this.check()].filter(Boolean).join('\n');
    line.fault = said ? '' : fault;
    this.show(true);
  },

  async ask(question) {
    const g = this.game;
    if (!g?.coached || !['user', 'held'].includes(g.state) || g.asking) return;
    g.asking = true;
    g.chat.push({ text: question });
    const got = await this.speak('ask', () => askFacts(engine, g, question));
    g.asking = false;
    if (!got) return;
    got.line.wait = false;
    got.line.text = got.said?.answer ?? (g.silent ? 'I cannot answer questions until the 1st, but Hint still works.' : 'I could not answer that one well. Ask it another way, or press Hint.');
    got.line.fault = got.said ? '' : got.fault;
    if (this.game === g) this.show(true);
  },

  // Hints come one step at a time, for the position or for a move on hold.
  async pointer() {
    const g = this.game, run = this.run, held = g.state === 'held';
    if (!held && !['user'].includes(g.state)) return;
    if (!held && !g.hint) {
      const before = await g.before;
      if (run !== this.run) return;
      g.hint = hintFor(g.chess.fen(), before);
      g.step = 0;
      this.tell(g.hint.question);
      return this.show();
    }
    const h = held ? g.mistake : g.hint;
    if (g.step >= 2) return;
    g.step++;
    this.tell(g.step >= 2 ? h.answer : h.focusText);
    this.show();
  },

  showChat(g, live) {
    const field = $('#say'), kept = field && { value: field.value, focus: document.activeElement === field, from: field.selectionStart, to: field.selectionEnd };
    const mine = ['user', 'held'].includes(g.state), held = g.state === 'held';
    const line = m => {
      if (m.i != null) {
        if (!g.sans[m.i]) return '';
        const own = g.fens[m.i].split(' ')[1] === g.me, k = g.grades[m.i];
        return `<button class="played" data-ply="${m.i + 1}"${g.view === m.i + 1 && !live ? ' aria-current="true"' : ''}><span>${own ? 'You' : 'Opponent'}</span><b>${esc(g.sans[m.i])}</b>${k ? `${gradeIcon(k)}<em style="color:${GRADES[k].color}">${GRADES[k].name}</em>` : ''}</button>`;
      }
      if (m.wait) return '<p class="says wait" role="status" aria-label="Coach is thinking"><i></i><i></i><i></i></p>';
      return m.text.split('\n').map(t => `<p class="${m.coach ? 'says' : 'asks'}">${esc(t)}</p>`).join('') + (m.fault ? `<p class="quiet warn">${esc(m.fault)} The built-in coach goes on.</p>` : '');
    };
    draw(`<div class="host"><img src="${pieceSrc('wK')}" alt=""><h2>Coach</h2><span class="quiet">${g.state === 'foe' ? (maia.ready ? 'Opponent is thinking' : 'Opponent is on the way') : g.state === 'checking' ? 'Checking your move' : held ? 'Your move is on hold' : `Your turn, move ${moveNo(g.chess.fen())}`}</span></div>${this.fetching()}
      <div class="scroll chat" aria-live="polite">${g.chat.map(line).join('')}</div>
      ${live ? '' : '<div class="quick"><button class="btn small" data-act="latest">Back to the game</button></div>'}
      ${held && live ? `<div class="quick">${g.step < 2 ? `<button class="btn small main" data-act="hint">${g.step ? 'Show the answer' : 'Give me a hint'}</button>` : ''}<button class="btn small plain" data-act="anyway">Play ${esc(g.mistake.played)} anyway</button></div>` : ''}
      <form class="name chat-ask"><input id="say" aria-label="Ask the coach" placeholder="Ask the coach" maxlength="300" autocomplete="off"><button class="btn" ${mine && !g.asking ? '' : 'disabled'}>Ask</button></form>
      <div class="foot"><button class="btn plain" data-act="hint" ${mine && !held && !(g.hint && g.step >= 2) ? '' : 'disabled'}>${!held && g.hint && g.step < 2 ? 'More help' : 'Hint'}</button><button class="btn plain" data-act="back" ${this.canUndo() ? '' : 'disabled'}>Take back</button><button class="btn plain" data-act="resign">Resign</button></div>`);
    const now = $('#say');
    if (kept) { now.value = kept.value; if (kept.focus) { now.focus({ preventScroll: true }); now.setSelectionRange(kept.from, kept.to); } }
    const box = panel.querySelector('.chat');
    if (live) box.scrollTop = box.scrollHeight;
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
    const next = Math.max(LEVELS[0], Math.min(LEVELS.at(-1), g.rating + step));
    if (!g.custom && !(store.auto && level()?.settled) && g.ucis.length >= 20 && next !== g.rating) { store.elo = next; g.nextRating = next; }
    if (g.from?.lesson && !resigned) store.learn[g.from.lesson] = { ...store.learn[g.from.lesson], played: true };
    keep();
    this.show();
    if ((g.rated || g.ucis.length >= 6) && g.ucis.some((_, i) => g.fens[i].split(' ')[1] === g.me)) this.analyse(g);
  },

  async analyse(g) {
    const won = g.won === null ? '1/2-1/2' : g.won === (g.me === 'w') ? '1-0' : '0-1';
    const names = [store.player, `Maia ${g.rating}`];
    if (g.me === 'b') names.reverse();
    const result = await analyseGame(engine, { id: `lvdvs ${Date.now()}`, white: names[0], black: names[1], date: today(), result: won, me: g.me, start: g.fens[0], moves: g.ucis, level: g.rating, rated: g.rated },
      // A rated game counts even when the next one has started.
      { movetime: 80, recheck: 400, book: await book, stopped: () => this.game !== g && !g.rated, onProgress: p => {
        const n = Math.round(p * 100);
        if (n === g.progress) return;
        g.progress = n;
        const line = mode === 'play' && this.game === g && g.view === g.ucis.length && panel.querySelector('.coach p');
        if (line) line.textContent = `Reviewing your moves, ${n}%`;
      } });
    if (!result) return;
    result.caught = g.held.filter(h => h.played !== g.ucis[h.ply]).length;
    const focus = habitNow();
    result.added = Date.now();
    if (g.bill) { g.bill.game = result.id; if (store.costs[g.bill.id]) store.costs[g.bill.id].game = result.id; }
    const was = level();
    store.games.unshift(result);
    if (g.rated) {
      const t = level(), moved = was && Math.round(t.r - was.r);
      g.levelLine = t.settled ? `Your level: ${convert('rapid', t.r, t.rd).value}${moved ? `, ${moved > 0 ? 'up' : 'down'} ${Math.abs(moved)}` : ''}.` : `${t.count} of 5 games played to find your level.`;
      const old = store.elo;
      if (follow() && store.elo !== old) g.nextRating = store.elo;
    }
    if (Object.keys(g.notes).length) store.notes[result.id] = { moves: g.notes, by: g.by, at: Date.now() };
    store.drills = [...g.held.filter(h => !result.drills.some(d => d.id === h.id)), ...store.drills].slice(0, 300);
    g.slips = new Set(result.drills.map(d => d.ply));
    g.reviewId = result.id;
    const n = result.drills.length;
    g.analysed = [greet(result, { grades: gradesOf(result), pos: positions(result) }), result.caught && `You avoided ${result.caught === 1 ? 'one more' : `${result.caught} more`} after a warning.`, n + result.caught && 'All of it is in Drills now.'].filter(Boolean).join(' ');
    if (focus) {
      const made = habitsIn(result)[focus.key] ?? 0, held = g.held.filter(h => h.played !== g.ucis[h.ply] && habitOf(h) === focus.key).length;
      g.habitLine = `Your habit, ${focus.name.toLowerCase()}: ${made ? times(made) : 'not once'} this game${held ? `, and caught ${times(held)} in time` : ''}.`;
    }
    keep();
    if (mode === 'play' && this.game === g) this.show();
  },

  act(name, el) {
    const g = this.game;
    const acts = {
      color: () => { store.color = el.dataset.color; keep(); board.flip(store.color === 'b'); this.drawSetup(); panel.querySelector(`[data-color=${store.color}]`).focus(); },
      start: () => this.start(),
      normal: () => { this.custom = null; this.setup(); },
      edit: () => this.edit(),
      pen: () => { this.custom.pen = el.dataset.pen || null; this.edit(); panel.querySelector(`[data-pen="${el.dataset.pen}"]`).focus(); },
      turn: () => { this.custom.turn = el.dataset.v; this.custom.error = null; this.edit(); },
      me: () => { this.custom.me = el.dataset.v; this.edit(); },
      empty: () => { this.custom.map = { e1: 'K', e8: 'k' }; this.custom.error = null; this.edit(); },
      fill: () => { this.custom.map = placementToMap(FIRST); this.custom.error = null; this.edit(); },
      begin: () => this.begin(this.custom.fen, this.custom.me),
      retry: () => this.begin(g.fens[0], g.me, g.from),
      source: () => { if (g.from.mode === 'review') { review.pick(g.from.id); review.ply = g.from.ply; review.keepPly = true; } go(g.from.mode); },
      resume: () => { this.game = this.parked; this.parked = null; board.flip(this.game.me === 'b'); this.turn(); },
      look: async () => { store.look = el.dataset.look; keep(); await setLook(store.look); board.restyle(); this.drawSetup(); panel.querySelector(`[data-look=${store.look}]`)?.focus(); },
      live: () => { store.live = el.dataset.live; keep(); this.drawSetup(); panel.querySelector(`[data-live=${store.live}]`)?.focus(); },
      habit: () => { store.habit = el.dataset.habit; this.choosing = false; keep(); this.drawSetup(); panel.querySelector('[data-act=choose]')?.focus(); },
      kind: () => { const k = el.dataset.kind; store.rated = k === 'rated'; if (k !== 'rated') store.coached = k === 'coached'; keep(); this.drawSetup(); panel.querySelector('[data-kind][aria-pressed=true]')?.focus(); },
      auto: () => { store.auto = true; this.drawSetup(); keep(); $('#range').focus(); },
      level: () => levelPanel.open(),
      choose: () => { this.choosing = true; this.drawSetup(); panel.querySelector('[data-habit][aria-pressed=true]')?.focus(); },
      ai: () => aiPanel.open(),
      practise: () => { drills.theme = 'habit'; drills.now = null; go('drills'); },
      new: () => { this.setup(); if (member()) openMember(); },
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
        const to = this.lastMine();
        if (to < 0) return;
        for (let i = g.ucis.length; i > to; i--) g.chess.undo();
        g.ucis.length = g.sans.length = to;
        g.fens.length = to + 1;
        g.evals.length = Math.min(g.evals.length, to + 1);
        g.jobs.length = Math.min(g.jobs.length, to + 1);
        g.grades.length = Math.min(g.grades.length, to);
        g.notes = Object.fromEntries(Object.entries(g.notes).filter(([i]) => i < to));
        g.said = null;
        g.chat = g.chat.filter(m => m.i == null || m.i < to);
        g.taught = null;
        g.back = true;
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
  arrow(d) { if (walk.step) walk.go(walk.at + d); else if (this.game) this.browse(this.game.view + d); },
};

// Plays a try on the board and asks the engine if it is good enough. Other good moves than the best one count.
async function judge(d, uci) {
  const next = new Chess(d.fen), m = next.move(toMove(uci)), best = uci === d.before.pv[0];
  board.set(next.fen(), { last: uci });
  const after = best ? { cp: -d.before.cp, mate: d.before.mate && -d.before.mate, pv: [] } : await evaluate(engine, next.fen(), { movetime: 500 });
  return { m, next, after, best, good: best || (loss(d.before, after) < 7 && !isBigMistake(uci, d.before, after, next.fen())) };
}

/* Learn */
// The words of a lesson with a small picture each. A star marks the piece that is meant.
const tiny = rows => `<svg viewBox="0 0 50 30" aria-hidden="true">${rows.flatMap((row, y) => [...row.matchAll(/(.)(\*?)/g)].map(([, c, star], x) => `<rect x="${x * 10}" y="${y * 10}" width="10" height="10" class="${star ? 'on' : (x + y) % 2 ? 'dark' : 'light'}"/>${c === '.' ? '' : `<image x="${x * 10 + .5}" y="${y * 10 + .5}" width="9" height="9" href="${pieceSrc((c < 'a' ? 'w' : 'b') + c.toUpperCase())}"/>`}`)).join('')}</svg>`;
const keyOf = l => `<div class="notes"><h3>Remember</h3><p>${esc(l.rule)}</p></div><dl class="words">${(l.words ?? []).map(([word, means, rows]) => `<div>${tiny(rows)}<dt>${esc(word)}</dt><dd>${esc(means)}</dd></div>`).join('')}</dl>`;

const learn = {
  units: null,
  session: null,

  async enter() {
    this.show();
    if (this.units) return;
    this.error = null;
    const load = path => fetch(path).then(r => (r.ok ? r.json() : null)).catch(() => null);
    // Units for members stay out of the public site until there is a server that checks who asks.
    const [first, ...rest] = await Promise.all([load('data/unit-1.json'), ...(atHome ? [2, 3, 4, 5, 6, 7, 8, 9, 10].map(n => load(`private/unit-${n}.json`)) : [])]);
    this.units = first && [first, ...rest.filter(Boolean)];
    this.error = this.units ? null : 'The lessons could not be loaded. Check your connection.';
    this.show();
  },

  start(id) {
    this.lesson = this.units.flatMap(u => u.lessons).find(l => l.id === id);
    const seen = new Set(this.lesson.tries.map(p => p.id));
    this.session = new Session(this.lesson, pickYours(this.lesson, allDrills(), habitOf, store.progress, seen));
    this.ready();
  },

  // A new item: nothing tried, no hint yet.
  ready() {
    const s = this.session, p = s.item;
    walk.close();
    this.state = 'ask';
    this.step = 0;
    this.clean = true;
    this.tried = null;
    if (s.over) {
      store.learn[this.lesson.id] = { ...store.learn[this.lesson.id], ...s.result() };
      keep();
    } else if (p.before) this.hint = hintFor(p.fen, p.before);
    this.picked = [];
    const fen = p?.fen ?? this.lesson.play.fen;
    if (board.root.getBoundingClientRect().top < 0) scrollTo(0, 0);
    board.flip(p?.me === 'b' || (!!p?.before && fen.split(' ')[1] === 'b'));
    this.show();
  },

  async move(uci) {
    const s = this.session, p = s?.item;
    if (!p?.before || !['ask', 'wrong'].includes(this.state)) return;
    this.state = 'checking';
    const { m, next, after, best, good } = await judge(p, uci);
    if (this.session?.item !== p || this.state !== 'checking') return;
    this.tried = { uci, san: m.san, fen: next.fen(), best };
    if (good) {
      this.state = 'right';
      s.solved(true, this.clean);
      if (p.mine && this.clean && !p.again) this.record(p, true);
    } else {
      this.state = 'wrong';
      this.told = makeLesson(p.fen, uci, p.before, after);
      this.reply = after.pv?.[0] ?? null;
      this.miss(p, uci, after);
    }
    this.show();
  },

  // A clicked square or a chosen plan.
  pick(what) {
    const p = this.session?.item;
    if (!['spot', 'plan'].includes(p?.kind) || !['ask', 'wrong'].includes(this.state) || this.picked.includes(what)) return;
    const good = p.kind === 'spot' ? find(p.want, p.fen).includes(what) : p.options[what].good;
    this.picked.push(what);
    this.state = good ? 'right' : 'wrong';
    if (good) this.session.solved(true, this.clean); else this.clean = false;
    this.show();
  },

  record(p, clean) {
    store.progress[p.id] = schedule(store.progress[p.id], clean);
    keep();
  },
  // The first wrong try of a position goes to Drills, so it comes back another day.
  miss(p, uci, after) {
    if (this.clean && !p.again) {
      if (p.mine) this.record(p, false);
      else if (after && !allDrills().some(d => d.id === p.fen)) { store.drills.unshift(makeDrill(p.fen, uci, p.before, after, { ply: 0, last: p.last, against: this.lesson.name, lesson: this.lesson.id, date: today() })); keep(); }
    }
    this.clean = false;
  },

  home() {
    board.flip(false);
    const us = this.units, h = habitNow();
    if (!us) {
      board.set(new Chess().fen());
      return draw(coach(this.error ? { title: this.error, buttons: [['reload', 'Try again', 'main']] } : { title: 'Loading' }) + '<div class="scroll"></div>');
    }
    const last = us.flatMap(u => u.lessons).filter(l => store.learn[l.id]?.done).sort((a, b) => store.learn[b.id].done - store.learn[a.id].done)[0];
    const next = last ? following(us, last.id, store.learn) : nextLesson(us, store.learn), on = next ?? us[0].lessons[0], doneIn = u => u.lessons.filter(l => store.learn[l.id]?.done).length;
    const first = on.show[0];
    board.set(first.fen, { marks: first.marks ?? {} });
    const row = (l, i) => {
      const r = store.learn[l.id], yours = h && l.habit === h.key;
      return `<button data-act="open" data-lesson="${l.id}"${l === next ? ' aria-current="step"' : ''}><i class="${r?.done ? 'done' : ''}">${r?.done ? '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7"/></svg>' : i + 1}</i><b>${esc(l.name)}</b><span>${r?.done ? `Done, ${r.first} of ${r.of} first try` : esc(l.about)}</span>${yours ? `<em>Your habit: ${h.name.toLowerCase()}</em>` : ''}</button>`;
    };
    const coming = us[0].coming.filter(n => !us.some(u => u.name === n));
    const block = u => `<details class="unit"${u.lessons.includes(on) ? ' open' : ''}><summary><h2>${esc(u.name)}</h2><span>${doneIn(u)} of ${u.lessons.length}</span><p>${esc(u.about)}</p></summary><div class="lessons">${u.lessons.map(row).join('')}</div></details>`;
    draw(`<div class="setup">${us.map(block).join('')}
      ${coming.length ? `<details class="more"><summary><b>${coming.length} more units are coming</b></summary><p class="coming">${coming.map(esc).join('<br>')}</p></details>` : ''}</div>
      <div class="foot">${next ? `<button class="btn main wide" data-act="open" data-lesson="${next.id}">${us.some(doneIn) ? 'Next lesson' : 'Start'}: ${esc(next.name)}</button>` : '<button class="btn main wide" data-act="drills">All done. Keep it fresh in Drills</button>'}</div>`);
  },

  // Questions about the board itself: click a square, or choose a plan. No engine needed.
  quiz(p, l, top) {
    const s = this.session, last = this.picked.at(-1), right = this.state === 'right', shown = this.state === 'shown', done = right || shown, wrong = this.state === 'wrong', spot = p.kind === 'spot';
    const answer = spot ? find(p.want, p.fen) : [], marks = {};
    if (spot && done) for (const q of answer) marks[q] = 'good';
    if (spot && wrong) marks[last] = 'wrong';
    if (!spot && done) Object.assign(marks, p.marks);
    const move = !spot && (p.options.find(o => o.good).move ?? p.move ?? p.threat), arrows = !spot && done && move ? [{ uci: move, kind: p.threat ? 'danger' : 'good' }] : [];
    if (wrong && p.options?.[last].move) arrows.push({ uci: p.options[last].move, kind: 'wrong' });
    if (spot && !done) {
      board.arrangeFree(placementToMap(p.fen), q => this.pick(q));
      board.mark(marks, []);
    } else board.set(p.fen, { marks, arrows });
    const names = isLine(p.want ?? '') ? `the ${answer[0]?.[0]} file` : answer.join(' and ');
    const info = right ? { tag: this.clean ? 'Correct' : 'Correct this time', tone: 'good', title: spot ? `Yes, ${isLine(p.want) ? names : last}.` : p.ask, text: [spot ? p.yes : p.options[last].why] }
      : shown ? { title: `The answer is ${names}.`, text: [p.yes, 'You get this one again at the end.'] }
      : { tag: wrong ? (spot ? `Not ${last}` : 'Not this one') : p.again ? 'Once more' : `Question ${s.at - l.show.length + 1} of ${s.total}`, tone: wrong ? 'danger' : undefined, title: p.ask, text: [wrong && (spot ? notThis(p.want, p.fen, last) : p.options[last].why), this.step && p.hint] };
    const choices = spot ? '' : `<div class="plans">${p.options.map((o, i) => `<button data-act="choose" data-i="${i}" class="${done && o.good ? 'good' : this.picked.includes(i) ? 'bad' : ''}" ${done || this.picked.includes(i) ? 'disabled' : ''}>${esc(o.text)}</button>`).join('')}</div>`;
    const foot = done ? '<button class="btn main wide" data-act="next">Next</button>' : !this.step ? '<button class="btn wide" data-act="step">Give me a hint</button>' : spot ? '<button class="btn wide" data-act="solve">Show the answer</button>' : '';
    draw(`${top}${coach(info)}${choices}<div class="scroll read">${spot || done || this.step ? keyOf(l) : ''}</div>${foot && `<div class="foot">${foot}</div>`}`, `${s.at} ${this.state}`);
  },

  show() {
    if (mode !== 'learn') return;
    bar(null);
    const s = this.session;
    if (!s) return this.home();
    const l = this.lesson, p = s.item;
    const top = `<div class="trail"><button class="btn plain small" data-act="leave"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3.5L5.5 8l4.5 4.5"/></svg>All lessons</button><div class="meter" role="progressbar" aria-label="Lesson" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(s.part * 100)}"><i style="width:${s.part * 100}%"></i></div></div>`;
    if (s.over) {
      board.set(l.play.fen);
      const r = store.learn[l.id], next = following(this.units, l.id, store.learn);
      return draw(top + coach({ tag: 'Lesson done', tone: 'good', title: `${r.first} of ${r.of} on the first try.`, text: [r.first === r.of ? 'Every one of them.' : l.tries[0].before ? 'Your wrong tries are in Drills now and come back another day.' : 'Do this lesson again in a few days and try for all of them.'] })
        + `<div class="scroll read"><p class="rule"><b>Remember</b> ${esc(l.rule)}</p><div class="playout"><h3>Now use it in a game</h3><p>${esc(l.play.goal)}</p><button class="btn" data-act="playout">Play it against the bot</button></div></div><div class="foot"><button class="btn main wide" data-act="${next ? 'open' : 'leave'}" data-lesson="${next?.id ?? ''}">${next ? `Next lesson: ${esc(next.name)}` : 'All lessons'}</button></div>`);
    }
    if (p.kind === 'show') {
      board.set(p.fen, { marks: p.marks ?? {}, arrows: (p.arrows ?? []).map(([uci, kind]) => ({ uci, kind })) });
      draw(top + `<div class="scroll told"><h2>${esc(l.name)}</h2>${l.show.slice(0, s.at + 1).map((x, i) => x.fen !== p.fen ? '' : `<div class="talk${i < s.at ? ' past' : ''}"><img src="${pieceSrc('wK')}" alt="Coach"><p>${esc(x.text)}</p></div>`).join('')}</div>
        <div class="foot">${s.at ? '<button class="btn plain" data-act="before">Back</button>' : ''}<button class="btn main" data-act="next">${l.show[s.at + 1] ? 'Next' : 'Let me try'}</button></div>`, `${s.at}`);
      const box = panel.querySelector('.told');
      box.scrollTop = box.scrollHeight;
      return;
    }
    if (!p.before) return this.quiz(p, l, top);
    const who = side(p.fen.split(' ')[1]), tempt = p.tempt && new Chess(p.fen).move(toMove(p.tempt)).san;
    let info, marks = {}, arrows = [], fen = p.fen, last = p.last ?? null, active = false, foot = '';
    const go = '<button class="btn main wide" data-act="next">Next</button>';
    if (this.state === 'right') {
      fen = this.tried.fen; last = this.tried.uci;
      marks = { [last.slice(2, 4)]: 'good' };
      info = { tag: this.clean ? 'Correct' : 'Correct this time', tone: 'good', title: `${this.tried.san} works.`, text: [this.tried.best ? this.hint.answer : `Good. ${this.hint.san} was possible too. ${this.hint.answer}`] };
      foot = go;
    } else if (this.state === 'shown') {
      arrows = [{ uci: p.before.pv[0], kind: 'good' }];
      info = { title: `The answer is ${this.hint.san}.`, text: [this.hint.answer, 'You get this one again at the end.'] };
      foot = go;
    } else {
      active = this.state !== 'checking';
      const wrong = this.state === 'wrong';
      if (this.step) marks = focusMarks(this.hint, this.step - 1, 'look');
      if (wrong && !this.step) { marks = { [this.tried.uci.slice(2, 4)]: 'danger' }; if (this.reply) arrows = [{ uci: this.reply, kind: 'danger' }]; }
      if (wrong) info = { tag: `${this.tried.san} does not work`, tone: 'danger', title: 'Try another move.', text: [this.step < 1 && this.told.why, this.step >= 1 && this.hint.question, this.step >= 2 && this.hint.focusText] };
      else info = { tag: p.mine ? `From your game against ${p.against}` : p.again ? 'Once more' : `Position ${s.at - l.show.length + 1} of ${s.total}`, title: p.mine ? `${who} to move. Find a better move than you did.` : `${who} to move. ${l.ask.replace('{tempt}', tempt ?? '')}`, text: [this.step >= 1 && this.hint.question, this.step >= 2 && this.hint.focusText] };
      foot = this.step < 2 ? `<button class="btn wide" data-act="step" ${active ? '' : 'disabled'}>${this.step ? 'Give me more' : 'Give me a hint'}</button>` : `<button class="btn wide" data-act="solve" ${active ? '' : 'disabled'}>Show the answer</button>`;
    }
    const done = ['right', 'shown'].includes(this.state);
    if (done) walk.open(`${p.id} done`, [{ name: `Show why ${this.hint.san}`, tone: 'good', steps: betterLine(p.fen, p.before) }]);
    else if (this.state === 'wrong') walk.open(`${p.id} ${this.tried.uci}`, [{ name: `Show what ${this.tried.san} allows`, tone: 'danger', steps: this.told.played }]);
    const taught = done || this.state === 'wrong';
    if (!(taught && showStep()) && this.state !== 'checking') board.set(fen, { last, active, marks, arrows });
    draw(`${top}${coach(info)}<div class="scroll read">${taught ? walk.html(esc, true) : ''}${walk.step ? '' : `<div class="notes"><h3>Remember</h3><p>${esc(l.rule)}</p></div>`}</div><div class="foot">${foot}</div>`, `${s.at} ${this.state}`);
  },

  act(name, el) {
    const s = this.session, acts = {
      reload: () => this.enter(),
      open: () => this.start(el.dataset.lesson ?? nextLesson(this.units, store.learn).id),
      leave: () => { this.session = null; walk.close(); this.show(); },
      drills: () => go('drills'),
      next: () => { s.next(); this.ready(); },
      before: () => { s.back(); this.ready(); },
      step: () => { this.step++; walk.go(-1); },
      choose: () => this.pick(Number(el.dataset.i)),
      solve: () => { if (s.item.before) this.miss(s.item); else this.clean = false; s.solved(false, false); this.state = 'shown'; this.show(); },
      playout: () => play.begin(this.lesson.play.fen, this.lesson.play.fen.split(' ')[1], { mode: 'learn', lesson: this.lesson.id, goal: this.lesson.play.goal, rule: this.lesson.rule }),
    };
    acts[name]?.();
  },
  arrow(d) { if (walk.step) walk.go(walk.at + d); else if (this.session?.item?.kind === 'show') { if (d > 0) this.act('next'); else if (this.session.at) this.act('before'); } },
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

  pool(theme = this.theme) {
    const h = theme === 'habit' && habitNow();
    return allDrills().filter(d => !theme || (h ? habitOf(d) === h.key : d.theme === theme));
  },

  next() {
    const d = nextDrill(this.pool(), store.progress, { recent: this.recent });
    this.now = d;
    this.state = 'ask';
    this.step = 0;
    this.clean = true;
    walk.close();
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
    this.state = 'checking';
    const { m, next, after, good } = await judge(d, uci);
    if (this.now !== d || this.state !== 'checking') return;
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
      this.lesson = makeLesson(d.fen, uci, d.before, after);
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
      const soon = Math.min(...this.pool().map(x => store.progress[x.id]?.due ?? Infinity));
      draw(coach({ title: 'Nothing left to drill here.', text: [Number.isFinite(soon) ? `Next one comes back ${new Date(soon).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}.` : 'Play a game and its mistakes show up here.'], buttons: this.theme ? [['every', 'Drill all types', 'main']] : [['play', 'Play a game', 'main']] }) + list);
      return;
    }
    const who = side(this.me());
    const from = d.lesson ? `From the lesson ${d.against}` : `From your game against ${d.against}, move ${moveNo(d.fen)}`, was = d.lesson ? 'In the lesson you tried' : 'In the game you played';
    let info, marks = {}, arrows = [], fen = d.fen, last = d.last, active = false;
    if (this.state === 'right') {
      fen = this.tried.fen; last = this.tried.uci;
      marks = { [last.slice(2, 4)]: 'good' };
      const own = this.tried.best ? this.hint.answer : this.tried.slower ? `${this.tried.san} keeps you winning, but there was a checkmate. ${this.hint.answer}` : `${this.tried.san} is good too. ${this.hint.answer}`;
      info = { tag: this.clean ? 'Correct' : 'Correct this time', tone: 'good', title: `${this.tried.san} works.`,
        text: [own, `${was} ${d.playedSan}. ${this.clean ? `Back in ${GAPS[store.progress[d.id].box]} day${GAPS[store.progress[d.id].box] > 1 ? 's' : ''} to check it stuck.` : 'It returns soon. Solve it first try to mark it solved.'}`], buttons: [['next', 'Next position', 'main']] };
    } else if (this.state === 'shown') {
      arrows = [{ uci: d.before.pv[0], kind: 'good' }];
      info = { title: `The answer is ${this.hint.san}.`, text: [this.hint.answer, `${was} ${d.playedSan}.`], buttons: [['next', 'Next position', 'main']] };
    } else if (this.state === 'wrong') {
      active = true;
      marks = this.step ? focusMarks(this.hint, 1, 'look') : { [this.tried.uci.slice(2, 4)]: 'danger' };
      if (!this.step && this.reply) arrows = [{ uci: this.reply, kind: 'danger' }];
      info = { tag: `${this.tried.san} loses ${this.why.loss} points of win chance`, tone: 'danger', title: 'Not this one. Try again.',
        text: [this.lesson.why.replace(/(?:^| )[^.]*was much stronger[^.]*\./, '') && !this.lesson.why.includes(this.hint.san) ? this.lesson.why : this.reply ? 'The arrow shows their reply.' : '', this.step ? this.hint.focusText : ''], buttons: [this.step ? ['solve', 'Show the answer', 'main'] : ['step', 'Give me a hint', 'main'], ['next', 'Skip', 'plain']] };
    } else {
      active = this.state === 'ask';
      marks = focusMarks(this.hint, this.step - 1, 'look');
      info = { tag: from, title: `${who} to move. Find a better move than you did.`, text: [this.step >= 1 && this.hint.question, this.step >= 2 && this.hint.focusText],
        buttons: [this.step < 2 ? ['step', this.step ? 'Give me more' : 'Give me a hint', 'main'] : ['solve', 'Show the answer', 'main'], ['next', 'Skip', 'plain']] };
    }
    const done = ['right', 'shown'].includes(this.state);
    const old = done && makeLesson(d.fen, d.played, d.before, d.after);
    if (done) walk.open(`${d.id} done`, [{ name: `Show why ${this.hint.san}`, tone: 'good', steps: old.better }, { name: `Show your ${d.playedSan}`, tone: 'danger', steps: old.played }]);
    else if (this.state === 'wrong') walk.open(`${d.id} ${this.tried.uci}`, [{ name: `Show what ${this.tried.san} allows`, tone: 'danger', steps: this.lesson.played }]);
    const teach = done || this.state === 'wrong';
    if (!(teach && showStep()) && this.state !== 'checking') board.set(fen, { last, active, marks, arrows });
    bar(whiteOf(d.fen, d.before));
    draw(coach(info) + (teach ? `<div class="scroll read">${done && !walk.step ? `<p class="why">${esc(old.why.replace(/\bthis move\b/gi, d.playedSan))}</p>` : ''}${walk.html(esc, true)}${done && !walk.step ? remember(old) : ''}</div>${walk.step ? '' : list}` : list) + `<div class="foot"><button class="btn plain" data-act="from">Play on from here</button></div>`);
  },

  themes() {
    const list = allDrills(), h = habitNow();
    const row = (key, label) => {
      const mine = this.pool(key);
      if (!mine.length) return '';
      const solid = mine.filter(d => (store.progress[d.id]?.box ?? 0) >= 1).length;
      return `<button data-act="theme" data-theme="${key ?? ''}" aria-pressed="${this.theme === key}"><b>${label}</b><span>${solid ? `${solid} of ${mine.length} solved` : mine.length}</span>${solid ? `<div class="meter"><i style="width:${(solid / mine.length) * 100}%"></i></div>` : ''}</button>`;
    };
    return `<div class="scroll list"><div class="head"><h3>What to drill</h3></div><div class="themes">${h?.kinds.length ? row('habit', `Your habit: ${h.name.toLowerCase()}`) : ''}${row(null, 'All types')}${Object.entries(THEMES).sort(([a], [b]) => list.filter(d => d.theme === b).length - list.filter(d => d.theme === a).length).map(([k, l]) => row(k, l)).join('')}</div></div>`;
  },

  act(name, el) {
    const acts = {
      step: () => { this.step++; if (this.state === 'ask' && this.step >= 2) this.clean = false; this.show(); },
      solve: () => { this.clean = false; this.record(false); this.state = 'shown'; this.show(); },
      next: () => this.next(),
      from: () => play.begin(this.now.fen, this.me(), { mode: 'drills' }),
      theme: () => { this.theme = el.dataset.theme || null; this.next(); panel.querySelector(`[data-theme="${this.theme ?? ''}"]`)?.focus(); },
      every: () => { this.theme = null; this.next(); },
      play: () => go('play'),
    };
    acts[name]?.();
  },
  arrow(d) { if (walk.step) walk.go(walk.at + d); },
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
    this.ply = 0;
    this.error = null;
    go('review');
    const done = await analyseGame(engine, game, { movetime: 80, recheck: 400, book: await book, stopped: () => run !== this.run, onProgress: p => {
      this.data.progress = Math.round(p * 100);
      const el = mode === 'review' && $('#working');
      if (el) el.textContent = `Finding the key moments, ${this.data.progress}%`;
    } });
    if (!done) return false;
    if (apiKey()) this.explain(done, true);
    store.games = [done, ...store.games.filter(g => g.id !== done.id)];
    keep();
    if (this.id === game.id) { this.data = null; if (mode === 'review') this.enter(); }
    return true;
  },

  // Your moves that decided the game, slips and finds. One request holds them all.
  keyMoves(g) {
    const grades = gradesOf(g);
    if (!grades) return g.drills.map(d => d.ply);
    const mine = i => (new Chess(g.start).turn() === g.me) === (i % 2 === 0);
    const jump = i => Math.abs(g.chance[i + 1] - g.chance[i]);
    const slips = new Set(g.drills.map(d => d.ply));
    return grades.map((_, i) => i).filter(i => mine(i) && (slips.has(i) || GRADES[grades[i]].key))
      .sort((a, b) => slips.has(b) - slips.has(a) || jump(b) - jump(a)).slice(0, 22).sort((a, b) => a - b);
  },

  // Key slips too small for a drill get the same story. The engine looks at them when the game is open.
  small: new Map(),
  async look(g) {
    const grades = gradesOf(g);
    if (!grades || this.small.has(g.id)) return;
    const found = {};
    this.small.set(g.id, found);
    for (const i of this.keyMoves(g)) {
      if (!['mistake', 'miss', 'blunder'].includes(grades[i]) || g.drills.some(d => d.ply === i)) continue;
      if (this.id !== g.id) { this.small.delete(g.id); return; }
      const before = await evaluate(engine, g.pos[i].fen, { movetime: 400 }), after = await evaluate(engine, g.pos[i + 1].fen, { movetime: 400 });
      found[i] = !!before.pv?.[0] && before.pv[0] !== g.moves[i] && loss(before, after) >= 3 && makeDrill(g.pos[i].fen, g.moves[i], before, after, { ply: i });
      if (this.data?.id === g.id && this.ply === i + 1 && !walk.step) this.show();
    }
  },

  // Where the click-through stands: the key moves before and after the one on the board.
  tour() {
    const g = this.data, keys = g?.chance && this.grading !== g.id ? this.keyMoves(g) : [];
    const at = this.ply - 1;
    return { keys, on: keys.indexOf(at), prev: keys.findLast(i => i < at), next: keys.find(i => i > at) };
  },
  stepper() {
    const { keys, on, prev, next } = this.tour();
    if (!keys.length) return `<div class="tour"><button class="btn" data-act="back" ${this.ply ? '' : 'disabled'}>Back</button><span>Move by move</span><button class="btn main" data-act="on" ${this.data.moves.length > this.ply ? '' : 'disabled'}>Next</button></div>`;
    const total = `${keys.length} key move${keys.length > 1 ? 's' : ''}`;
    const last = next == null && this.ply;
    return `<div class="tour" role="group" aria-label="Key moves"><button class="btn" data-act="prev" title="P" ${prev == null ? 'disabled' : ''}>Previous</button><span role="status">${on < 0 ? (!this.ply ? total : next == null ? 'Past the last one' : `Next: key move ${keys.indexOf(next) + 1}`) : `Key move ${on + 1} of ${keys.length}`}</span><button class="btn main" data-act="${last ? 'top' : 'next'}" title="N">${last ? 'Overview' : this.ply ? 'Next' : 'Start'}</button></div>`;
  },

  // Fills in the grades of a game analysed before they existed.
  async grade(g) {
    if (this.grading === g.id) return;
    this.grading = g.id;
    this.show();
    const done = await gradeGame(engine, g, { book: await book, stopped: () => this.id !== g.id, onProgress: p => {
      const el = mode === 'review' && $('#grading');
      if (el) el.textContent = `Grading the moves, ${Math.round(p * 100)}%`;
    } });
    if (this.grading === g.id) this.grading = null;
    if (!done) return;
    Object.assign(allGames().find(x => x.id === g.id) ?? {}, done);
    keep();
    if (this.data?.id === g.id) { Object.assign(this.data, done); this.show(); }
  },

  // Has a language model explain moves, from facts the engine and the board give it.
  async explain(game, keyOnly = false) {
    if (this.writing) return;
    this.writing = { id: game.id, percent: 0 };
    this.wrote = null;
    this.show();
    const grades = gradesOf(game);
    const about = i => {
      const d = game.drills.find(x => x.ply === i), h = d && habits().find(x => x.key === habitOf(d) && x.total > 1);
      return { grade: grades && GRADES[grades[i]].name, habit: h ? `${h.name}, ${h.total} times in ${h.per.length} games. ${h.fix}` : null };
    };
    const bill = newRun(() => store.costs, game.id);
    const own = apiKey();
    const result = await explainGame(engine, game, own || FREE, {
      onCost: usd => bill.add(usd),
      only: keyOnly ? this.keyMoves(game) : null,
      about,
      have: store.notes[game.id]?.moves,
      onNotes: fresh => {
        store.notes[game.id] = { ...store.notes[game.id], moves: { ...store.notes[game.id]?.moves, ...fresh }, at: Date.now() };
        keep();
        if (this.id === game.id) this.show();
      },
      onProgress: p => {
        this.writing.percent = Math.round(p * 100);
        const el = mode === 'review' && $('#writing');
        if (el) el.textContent = this.writingText();
      },
    }).catch(e => ({ error: e.message, models: [] }));
    if (store.notes[game.id] && result.models.length) store.notes[game.id].by = result.models.join(' and ');
    this.writing = null;
    this.wrote = { id: game.id, error: result.error ?? (result.partial ? 'The language models are busy. Try again in a few minutes.' : null) };
    keep();
    this.show();
    if (own) this.quota = await quota(own); else this.free = await freeLeft();
    this.show();
  },
  writingText() { return `Coach is writing, ${this.writing.percent}%`; },

  // On the overview: the one button that starts the AI, how far it is, or who wrote the texts.
  ai(g) {
    const made = store.notes[g.id], key = this.keyMoves(g).filter(i => !made?.moves[i]).length;
    const error = this.wrote?.id === g.id && this.wrote.error;
    const usd = costOf(store.costs, g.id), cost = usd ? ` for <button class="link" data-act="ai">${money(usd)}</button>` : '';
    const by = made ? `<p class="quiet">Explained by ${esc(made.by ?? 'AI')}${cost}. It can be wrong.</p>` : '';
    if (!key) return by;
    const own = !!apiKey(), free = this.free?.left;
    if (!own && !free) return by || (free === 0 ? '<p class="quiet">Your free AI reviews are used up this month. <button class="link" data-act="ai">Use your own key</button></p>' : '<p class="quiet">AI can explain your key moves too. <button class="link" data-act="ai">Add a key</button></p>');
    const left = own ? (this.quota?.paid || this.quota?.left == null ? '' : `${this.quota.left} free left today`) : `${free} free left this month`;
    return `${error ? `<p class="quiet warn" role="status">${esc(error)}</p>` : ''}<div class="ask"><button class="btn" data-act="key" ${this.writing ? 'disabled' : ''}>Explain ${key === 1 ? 'my key move' : `my ${key} key moves`} with AI</button>${left ? `<span class="quiet">${left}</span>` : ''}</div>`;
  },

  async setKey(key) {
    const error = !/^sk-or-[\w-]{10,}$/.test(key) ? 'An OpenRouter key starts with sk-or-.' : (await quota(key)).bad ? 'OpenRouter does not accept that key.' : null;
    if (!error) { store.key = key; keep(); this.quota = await quota(key); this.show(); }
    return error;
  },
  dropKey() { store.key = ''; this.quota = null; keep(); this.meet(); this.show(); },

  // Asks how many reviews are left: on your key, or free ones without a key.
  meet() {
    if (apiKey()) { if (!this.quota) { this.quota = {}; quota(apiKey()).then(q => { this.quota = q; if (!this.writing) this.show(); }); } }
    else if (!this.free) { this.free = {}; freeLeft().then(f => { this.free = f; if (!this.writing) this.show(); }); }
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
      if (!this.keepPly) this.ply = 0;
    }
    if (this.keepPly) this.keepPly = false;
    board.flip(this.data.me === 'b');
    this.show();
    if (this.data.chance && !gradesOf(this.data)) this.grade(this.data);
    this.meet();
  },

  // The whole game in one table, yours on the left.
  report(g, grades) {
    const first = new Chess(g.start).turn();
    const count = (k, own) => grades.filter((x, i) => x === k && ((i % 2 === 0) === (first === g.me)) === own).length;
    const rows = Object.entries(GRADES).map(([k, v]) => [k, v, count(k, true), count(k, false)]).filter(r => r[2] || r[3]);
    const h = habitNow(), n = h && (habitsIn(g)[h.key] ?? 0);
    return `<div class="report"><div class="names"><span></span><b>You</b><i></i><b>Them</b></div>${rows.map(([k, v, a, b]) => `<div><span>${v.name}</span><b style="color:${v.color}">${a}</b>${gradeIcon(k)}<b style="color:${v.color}">${b}</b></div>`).join('')}</div>
      ${h ? `<p class="rule"><b>Your habit</b> ${h.name}: ${n ? times(n) : 'not once'} in this game.</p>` : ''}`;
  },

  show() {
    if (mode !== 'review') return;
    const g = this.data;
    if (this.notice) {
      board.set(new Chess().fen());
      bar(null);
      return draw(coach({ title: 'That game could not be opened.', tag: this.notice, tone: 'danger', text: ['Try the link again, or get your latest games from chess.com.'], buttons: allGames().length ? [['dismiss', 'Show my games', 'main']] : [] }) + '<div class="scroll"></div>');
    }
    if (!g) return draw(coach({ title: 'No games yet.', text: ['Play one, or get your latest games from chess.com.'] }) + `<div class="pad">${this.form()}</div><div class="scroll"></div>`);
    const at = g.pos[this.ply];
    const slip = g.drills.find(d => d.ply === this.ply - 1) ?? this.small.get(g.id)?.[this.ply - 1];
    const grades = gradesOf(g);
    if (this.grading !== g.id) this.look(g);
    const grade = grades?.[this.ply - 1];
    const lesson = slip && makeLesson(slip.fen, slip.played, slip.before, slip.after);
    if (slip) walk.open(slip.id, [{ name: `Show ${lesson.better[0]?.san}`, tone: 'good', steps: lesson.better }, { name: `Show what ${slip.playedSan} allows`, tone: 'danger', steps: lesson.played }]); else walk.close();
    if (!showStep()) board.set(at.fen, { last: this.ply ? g.moves[this.ply - 1] : null, grade,
      arrows: slip && slip.after.pv[0] ? [{ uci: slip.after.pv[0], kind: 'danger' }] : [] });
    bar(g.chance ? g.chance[this.ply] : null);
    const mine = (g.chance ?? g.pos.map(() => 50)).map(w => (g.me === 'w' ? w : 100 - w));
    const n = Math.max(1, mine.length - 1);
    const y = v => 4 + (100 - v) * 0.56;
    const xy = mine.map((v, i) => `${((i / n) * 380).toFixed(1)},${y(v).toFixed(1)}`);
    const label = (name, elo) => `${esc(name)}${elo ? ` <b>${elo}</b>` : ''}`;
    const about = `<p class="about">${label(g.white, g.whiteElo)} against ${label(g.black, g.blackElo)}${paceText(g.timeControl) ? `, ${paceText(g.timeControl)}` : ''}</p>`;
    const list = allGames();
    const names = (list.some(x => x.id === g.id) ? list : [g, ...list]).map(x => {
      const won = x.result === '1/2-1/2' ? 'draw' : !/^[01]-[01]$/.test(x.result) ? 'no result' : (x.result === '1-0') === (x.me === 'w') ? 'won' : 'lost';
      return `<option value="${esc(x.id)}" ${x.id === g.id ? 'selected' : ''}>${esc(x.me === 'w' ? x.black : x.white)}, ${won}, ${esc(x.date)}</option>`;
    }).join('');
    const slips = new Set(g.drills.map(d => d.ply));
    const time = slip ? spent(g, slip.ply) : null;
    const no = f => `${moveNo(f)}${f.split(' ')[1] === 'w' ? '.' : '…'}`;
    const head = text => `${grade ? gradeIcon(grade) : ''}<span>${text}${grade ? ` <em style="color:${GRADES[grade].color}">${GRADES[grade].name}</em>` : ''}</span>`;
    const at0 = this.ply - 1, note = store.notes[g.id]?.moves?.[at0];
    const words = note ?? (at0 >= 0 ? say(g, at0, { grades, pos: g.pos, lesson: slip && lesson, repeat: slip && repeated(g, slip) }) + (time == null ? '' : ` You spent ${time < 10 ? time.toFixed(1) : Math.round(time)} s on it.`)
      : greet(g, { grades, pos: g.pos }) || 'Step through with the arrow keys.');
    const said = `<h2>${slip ? `${head(`${no(slip.fen)} ${esc(slip.playedSan)}`)}${slip.loss >= 10 ? `<small>−${slip.loss}% win chance</small>` : ''}`
      : this.ply ? head(`${no(g.pos[this.ply - 1].fen)} ${esc(at.san)}`) : esc(g.opening ?? 'Start')}</h2>${this.ply ? '' : about}<div class="talk"><img src="${pieceSrc('wK')}" alt="Coach"><p>${esc(words)}</p></div>`;
    const status = this.writing?.id === g.id ? `<p id="writing" class="quiet" role="status">${this.writingText()}</p>` : this.grading === g.id ? '<p id="grading" class="quiet" role="status">Grading the moves</p>' : '';
    const others = g.moves.filter((_, i) => !store.notes[g.id]?.moves[i]).length;
    const every = apiKey() && grades && !this.writing && others > 4 ? `<button data-act="explain">Explain every move with AI</button>` : '';
    const moves = moveList(g.pos.slice(1).map(p => p.san), this.ply, slips, g.start, grades);
    draw(`<div class="pad"><div class="which"><select id="games" aria-label="Game">${names}</select>
        <details class="menu"><summary class="btn" aria-label="More"><i></i><i></i><i></i></summary><div><button data-act="from" ${problem(walk.step?.fen ?? at.fen) ? 'disabled' : ''}>Play from here</button><button data-act="fetch">Get new games</button>${every}<button data-act="ai">AI key and costs</button></div></details></div>
      ${this.busy ? `<p id="busy" class="quiet none" role="status">${esc(this.busy)}</p>` : this.asking ? `<div class="none">${this.form()}</div>` : this.error ? `<p class="quiet none" role="status">${esc(this.error)}</p>` : ''}
      ${g.chance ? `<div class="graph-wrap" title="Your win chance"><svg class="graph" viewBox="0 0 380 64" preserveAspectRatio="none" role="img" aria-label="Your win chance through the game">
        <path class="area" d="M0,64L${xy.join('L')}L380,64Z"/><line class="mid" x1="0" x2="380" y1="32" y2="32"/><path class="line" d="M${xy.join('L')}"/></svg>
        ${this.ply ? `<u style="left:${(this.ply / n) * 100}%"></u>` : ''}${(grades ? this.keyMoves(g) : []).map(i => `<i class="${i === this.ply - 1 ? 'on' : ''}" style="left:${((i + 1) / n) * 100}%;top:${(y(mine[i + 1]) / 64) * 100}%;background:${GRADES[grades[i]].color}"></i>`).join('')}</div>` : `<p id="working" class="working" role="status">Finding the key moments, ${g.progress ?? 0}%</p>`}</div>
      <div class="scroll read"><div class="said">${said}${this.ply && note ? '<p class="quiet by">Written by AI. It can be wrong.</p>' : ''}</div>
        ${this.ply ? status : `${status || (g.chance ? this.ai(g) : '')}${grades ? this.report(g, grades) : ''}`}
        ${slip ? (walk.step ? '' : this.should(shouldHave(lesson, slip.before, slip.after))) + walk.html(esc, true) + (walk.step ? '' : remember(lesson)) : slip === false ? '<p class="quiet fine">On a longer look, nothing was clearly better than this move.</p>' : ''}</div>
      ${this.ply && !walk.step ? `<div class="head"><h3>Moves</h3><button class="btn plain small" data-act="from" ${problem(walk.step?.fen ?? at.fen) ? 'disabled' : ''}>Play from here</button></div><div class="scroll list">${moves}</div>` : ''}
      <div class="foot">${this.stepper()}</div>`, `${g.id} ${this.ply}`);
  },

  should({ san, why }) {
    return `<div class="should">${gradeIcon('best')}<h3>Should’ve played ${esc(san)}</h3><p>${esc(why)}</p></div>`;
  },

  form() {
    return `<form class="name"><input id="player" aria-label="Your chess.com name" placeholder="chess.com name" value="${esc(store.player)}" autocomplete="off" spellcheck="false"><button class="btn">${esc(this.busy ?? 'Get my games')}</button></form>${this.error ? `<p class="quiet" role="status">${esc(this.error)}</p>` : ''}`;
  },

  async fetchGames(name) {
    if (this.busy) return;
    this.asking = false;
    if (!/^[\w-]{2,30}$/.test(name)) { this.asking = true; this.error = 'That is not a chess.com name.'; return modes[mode].enter(); }
    store.player = name;
    keep();
    this.busy = 'Fetching';
    modes[mode].enter();
    let pgns = [];
    try {
      const base = `https://api.chess.com/pub/player/${name.toLowerCase()}/games/archives`;
      const r = await fetch(base);
      if (r.status === 404) this.asking = true;
      if (r.status === 404) throw new Error(`chess.com has no player called ${name}.`);
      if (!r.ok) throw new Error('chess.com did not answer. Try again in a minute.');
      const months = (await r.json()).archives.slice(-6).reverse();
      for (const url of months) {
        if (pgns.length >= 20 || !url.startsWith('https://api.chess.com/')) break;
        const { games } = await (await fetch(url)).json();
        pgns.push(...games.filter(g => g.rules === 'chess' && g.pgn).reverse().map(g => g.pgn));
      }
      await readAnchor();
      if (!pgns.length) throw new Error(`${name} has no finished games yet.`);
    } catch (e) {
      this.busy = null;
      this.asking ||= !allGames().length;
      this.error = e instanceof TypeError ? 'chess.com could not be reached.' : e.message;
      return modes[mode].enter();
    }
    this.busy = null;
    await this.add(pgns.slice(0, 20).reverse());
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
      const r = await analyseGame(engine, g, { movetime: 80, recheck: 400, book: await book, onProgress: p => {
        this.busy = `Analysing ${done + 1} of ${list.length}, ${Math.round(p * 100)}%`;
        const b = panel.querySelector(mode === 'review' ? '#busy' : '.name button');
        if (b) b.textContent = this.busy;
      } });
      r.added = Date.now();
      store.games.unshift(r);
      done++;
      keep();
    }
    this.busy = null;
    const parts = [done && `${done} new game${done > 1 ? 's' : ''} added.`, old && `${old} already here.`, other && `${other} without the player ${store.player}.`, bad && `${bad} could not be read.`].filter(Boolean);
    if (done) this.pick(store.games[0].id);
    this.error = parts.join(' ') || 'No new games.';
    if (mode === 'review' || (mode === 'play' && !play.game)) modes[mode].enter();
  },

  act(name, el) {
    if (name === 'dismiss') { this.notice = null; this.enter(); }
    if (name === 'next' || name === 'prev') { const to = this.tour()[name]; if (to != null) this.browse(to + 1); }
    if (name === 'top') this.browse(0);
    if (name === 'back' || name === 'on') this.browse(this.ply + (name === 'on' ? 1 : -1));
    if (name === 'from') play.begin(walk.step?.fen ?? this.data.pos[this.ply].fen, this.data.me, { mode: 'review', id: this.id, ply: this.ply });
    if (name === 'explain') this.explain(this.data);
    if (name === 'key') this.explain(this.data, true);
    if (name === 'ai') aiPanel.open();
    if (name === 'fetch') { if (store.player) this.fetchGames(store.player); else { this.asking = true; this.show(); $('#player').focus(); } }
  },
  browse(ply) { if (this.data) { walk.close(); this.ply = Math.max(0, Math.min(this.data.moves.length, ply)); this.show(); } },
  arrow(d) { if (walk.step) walk.go(walk.at + d); else this.browse(this.ply + d); },
};

const modes = { learn, play, drills, review };
const today = () => new Date().toLocaleDateString('sv-SE');

function markTabs() {
  document.body.dataset.mode = mode;
  document.querySelectorAll('[role=tab]').forEach(t => {
    t.setAttribute('aria-selected', t.dataset.mode === mode);
    t.tabIndex = t.dataset.mode === mode ? 0 : -1;
  });
}

function go(to) {
  mode = to;
  walk.close();
  markTabs();
  modes[to].enter();
}

$('.tabs').addEventListener('click', e => { const t = e.target.closest('[data-mode]'); if (t) { go(t.dataset.mode); if (e.detail) t.blur(); } });
panel.addEventListener('click', e => {
  const b = e.target.closest('[data-act], [data-ply]');
  if (b?.dataset.act) { if (!walk.act(b.dataset.act, b)) modes[mode].act(b.dataset.act, b); }
  else if (b) modes[mode].browse?.(Number(b.dataset.ply));
  const graph = e.target.closest('.graph');
  if (graph) {
    const r = graph.getBoundingClientRect();
    review.browse(Math.round(((e.clientX - r.left) / r.width) * review.data.moves.length));
  }
});
const shut = () => { const m = panel.querySelector('details.menu[open]'); if (m) m.open = false; return m; };
document.addEventListener('click', e => { if (!e.target.closest('.menu > summary')) shut(); });
panel.addEventListener('input', e => {
  if (e.target.id === 'range') { store.auto = false; store.elo = Number(e.target.value); $('#rating').textContent = store.elo; keep(); }
  if (e.target.id === 'stop') { store.stop = e.target.checked; keep(); }
  if (e.target.id === 'games') { review.pick(e.target.value); review.enter(); $('#games').focus(); }
});
panel.addEventListener('change', e => { if (e.target.id === 'fen') play.paste(e.target.value); });
panel.addEventListener('submit', e => { e.preventDefault(); if (e.target.matches('.chat-ask')) { const f = $('#say'), q = f.value.trim(); if (q && !e.target.querySelector('button').disabled) { f.value = ''; play.ask(q); } return; } review.fetchGames($('#player').value.trim()); });
addEventListener('keydown', e => {
  if (e.ctrlKey || e.metaKey || e.altKey || e.target.matches('input, select')) return;
  if (e.target.matches('[role=tab]') && e.key.startsWith('Arrow')) {
    const names = Object.keys(modes);
    go(names[(names.indexOf(mode) + (e.key === 'ArrowRight' ? 1 : names.length - 1)) % names.length]);
    $(`#tab-${mode}`).focus();
    return;
  }
  if (e.key === 'Escape') shut()?.firstElementChild.focus();
  if (e.key === 'ArrowLeft') modes[mode].arrow?.(-1);
  else if (e.key === 'ArrowRight') modes[mode].arrow?.(1);
  else if (e.key === 'h') (panel.querySelector('[data-act=step], [data-act=solve]') ?? panel.querySelector('[data-act=hint]'))?.click();
  else if (e.key === 'n') panel.querySelector('[data-act=next]')?.click();
  else if (e.key === 'p') panel.querySelector('[data-act=prev]')?.click();
});
engine.failed.then(() => draw(coach({ tag: 'Engine stopped', tone: 'danger', title: 'The chess engine could not start.', text: ['Start the app with ./lvdvs instead of opening the file directly, then reload.'] })));

if (!atHome) offerExtension($('#get-extension'), $('#get'));
const aiPanel = new AiPanel($('#ai'), { costs: () => store.costs, synced: () => !!shared.state(), key: () => ({ any: !!apiKey(), own: !!store.key }), quota: async () => (apiKey() ? quota(apiKey()) : null),
  free: () => review.free?.left, save: key => review.setKey(key), drop: () => review.dropKey(), changed: () => { if (mode === 'play' && !play.game && !play.custom) play.setup(); } });
const levelPanel = new LevelPanel($('#level'), { level, anchored, fresh: async () => store.player && !(anchored() && Date.now() - store.anchor.read < 3600_000) && readAnchor() });
$('#ai-open').addEventListener('click', () => aiPanel.open());
$('#about-open').addEventListener('click', () => $('#about').showModal());
$('#about').addEventListener('click', e => { if (e.target.id === 'about' || e.target.closest('[data-close]')) $('#about').close(); });
const syncPanel = new SyncPanel($('#sync'), $('#sync-open'), shared, { now: syncNow, changed: refresh });
keep();
syncNow();
document.addEventListener('visibilitychange', () => {
  const s = shared.state();
  if (s && (document.hidden ? shared.dirty : Date.now() - s.last > 60_000)) syncNow();
});
// A member link holds a personal code. The server knows if it is good.
async function openMember() {
  const code = location.hash.match(/^#member=([\w-]{20,60})$/)?.[1];
  if (code) { history.replaceState(null, '', location.pathname); store.member = code; store.coached = true; store.rated = false; keep(); }
  if (!store.member || atHome) return;
  const r = await fetch('/api/live', { headers: { Authorization: `Bearer ${store.member}` } }).catch(() => null);
  if (r?.status === 401) { store.member = ''; keep(); }
  if (r?.ok) play.games = (await r.json().catch(() => ({}))).games ?? null;
  if (mode === 'play' && !play.game && !play.custom) play.drawSetup();
}
async function openLink() {
  const link = readLink(location.hash, store.player);
  if (!link) return false;
  if (link.error) { review.fail(link.error); return true; }
  const hash = location.hash;
  review.open(link.game).then(done => { if (done && location.hash === hash) history.replaceState(null, '', '/review'); });
  return true;
}
openMember();
addEventListener('hashchange', () => { openMember(); openLink(); });
if (!(await openLink())) go({ '/review': 'review', '/learn': 'learn' }[location.pathname] ?? 'play');
if (new URLSearchParams(location.search).has('debug')) window.lvdvs = { learn, play, drills, review, store, board, maia, engine, walk };
