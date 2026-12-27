import { amount } from './lesson.js';

// Steps through the lines of a lesson on the board.
export class Walk {
  constructor(changed) {
    this.changed = changed;
    this.close();
  }

  close() {
    clearTimeout(this.timer);
    this.lesson = null;
    this.lines = [];
    this.line = 0;
    this.at = -1;
    this.playing = false;
  }

  // `lines` is a list of { name, tone, steps }.
  open(key, lines) {
    if (this.key === key && this.lines.length === lines.length) return;
    this.close();
    this.key = key;
    this.lines = lines.filter(l => l.steps.length);
  }

  get steps() { return this.lines[this.line]?.steps ?? []; }
  get step() { return this.steps[this.at] ?? null; }

  // What the board should show, or null when no step is picked.
  get view() {
    const s = this.step;
    if (!s) return null;
    const next = this.steps[this.at + 1];
    return { fen: s.fen, last: s.uci, marks: Object.fromEntries(s.marks.map(q => [q, s.mine ? 'look' : 'danger'])), arrows: next && !this.playing ? [{ uci: next.uci, kind: next.mine ? 'look' : 'danger' }] : [] };
  }

  go(at) {
    this.halt();
    this.at = Math.max(-1, Math.min(this.steps.length - 1, at));
    this.changed();
  }

  halt() {
    clearTimeout(this.timer);
    this.playing = false;
  }

  play() {
    if (this.playing) { this.halt(); return this.changed(); }
    this.playing = true;
    if (this.at >= this.steps.length - 1) this.at = -1;
    const tick = () => {
      this.at++;
      if (this.at >= this.steps.length - 1) this.playing = false;
      else this.timer = setTimeout(tick, 900 + this.steps[this.at].text.length * 22);
      this.changed();
    };
    tick();
  }

  act(name, el) {
    if (name === 'line') { this.halt(); this.line = Number(el.dataset.line); this.at = -1; this.changed(); }
    else if (name === 'unfold') { const i = Number(el.dataset.line), open = this.at >= 0 && this.line === i; this.line = i; this.go(open ? -1 : 0); }
    else if (name === 'walk') this.go(Number(el.dataset.at));
    else if (name === 'run') this.play();
    else if (name === 'unwalk') this.go(-1);
    else return false;
    return true;
  }

  // With `fold`, a line opens on the board and in the panel only when its button is pressed.
  html(esc, fold = false) {
    if (!this.lines.length) return '';
    const open = i => this.at >= 0 && i === this.line;
    const doors = fold && `<div class="seg lines">${this.lines.map((l, i) => `<button data-act="unfold" data-line="${i}" class="${l.tone}" aria-pressed="${open(i)}">${esc(l.name)}</button>`).join('')}</div>`;
    if (fold && this.at < 0) return `<div class="lesson">${doors}</div>`;
    const tabs = doors ? doors : this.lines.length > 1 ? `<div class="seg lines">${this.lines.map((l, i) => `<button data-act="line" data-line="${i}" class="${l.tone}" aria-pressed="${i === this.line}">${esc(l.name)}</button>`).join('')}</div>` : `<h3>${esc(this.lines[0].name)}</h3>`;
    const rows = this.steps.map((s, i) => `<li><button data-act="walk" data-at="${i}" class="${s.mine ? 'mine' : 'theirs'}"${i === this.at ? ' aria-current="true"' : ''}><b><i>${s.no}</i> ${esc(s.san)}</b><span>${esc(s.text)}</span>${s.net ? `<em class="${s.net > 0 ? 'up' : 'down'}">${s.net > 0 ? 'Up' : 'Down'} ${amount(Math.abs(s.net))}</em>` : ''}</button></li>`).join('');
    return `<div class="lesson">${tabs}<ol class="steps">${rows}</ol>
      <div class="row"><button class="btn" data-act="run">${this.playing ? 'Pause' : this.at >= 0 && this.at < this.steps.length - 1 ? 'Play the rest' : 'Play this line'}</button>${this.at >= 0 ? '<button class="btn plain" data-act="unwalk">Back to the position</button>' : ''}</div></div>`;
  }
}
