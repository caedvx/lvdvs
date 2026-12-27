import { Chess } from '../vendor/chess.js';
import { NAME, side, toUci } from './coach.js';
import { GRADES, gradeIcon } from './grade.js';
import { pieceSrc } from './look.js';

const FILES = 'abcdefgh';
const svg = (tag, attrs) => {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const k in attrs) el.setAttribute(k, attrs[k]);
  return el;
};

export class Board {
  constructor(root, onMove) {
    this.root = root;
    this.onMove = onMove;
    this.flipped = false;
    this.active = false;
    this.pieces = new Map();
    this.marks = {};
    this.arrows = [];
    this.selected = null;
    this.cursor = 'e2';
    this.chess = new Chess();
    root.tabIndex = 0;
    root.setAttribute('role', 'application');
    root.setAttribute('aria-label', 'Chess board. Arrow keys move the cursor, Enter picks a square.');
    this.squares = document.createElement('div');
    this.squares.className = 'squares';
    this.layer = document.createElement('div');
    this.layer.className = 'pieces';
    this.overlay = svg('svg', { viewBox: '0 0 8 8', class: 'arrows' });
    this.overlay.setAttribute('aria-hidden', 'true');
    this.say = document.createElement('p');
    this.say.className = 'sr';
    this.say.setAttribute('aria-live', 'assertive');
    this.badge = document.createElement('div');
    this.badge.className = 'badge';
    root.append(this.squares, this.layer, this.overlay, this.badge, this.say);
    this.cells = {};
    for (let i = 0; i < 64; i++) {
      const cell = document.createElement('div');
      this.squares.append(cell);
    }
    this.label();
    root.addEventListener('pointerdown', e => this.down(e));
    root.addEventListener('keydown', e => this.key(e));
  }

  label() {
    [...this.squares.children].forEach((cell, i) => {
      const col = i % 8, row = Math.floor(i / 8);
      const file = this.flipped ? 7 - col : col, rank = this.flipped ? row + 1 : 8 - row;
      const sq = FILES[file] + rank;
      this.cells[sq] = cell;
      cell.dataset.sq = sq;
      cell.className = (file + rank) % 2 ? 'dark' : 'light';
      cell.dataset.rank = col === 0 ? rank : '';
      cell.dataset.file = row === 7 ? FILES[file] : '';
    });
  }

  at(sq) {
    const f = FILES.indexOf(sq[0]), r = Number(sq[1]) - 1;
    return this.flipped ? [7 - f, r] : [f, 7 - r];
  }

  place(el, sq) {
    const [x, y] = this.at(sq);
    el.style.transform = `translate(${x * 100}%, ${y * 100}%)`;
  }

  // Swaps the piece pictures after the look changes.
  restyle() {
    this.pieces.forEach(el => { el.firstChild.src = pieceSrc(el.dataset.piece); });
  }

  flip(to = !this.flipped) {
    this.flipped = to;
    this.label();
    this.pieces.forEach((el, sq) => this.place(el, sq));
    this.paint();
  }

  set(fen, { last = null, active = false, marks = {}, arrows = [], grade = null } = {}) {
    this.closePromotion();
    this.edit = null;
    this.grade = last ? grade : null;
    this.chess = new Chess(fen);
    this.active = active;
    this.last = last;
    this.marks = marks;
    this.arrows = arrows;
    this.selected = null;
    const want = new Map();
    for (const row of this.chess.board()) for (const p of row) if (p) want.set(p.square, p.color + p.type.toUpperCase());
    this.arrange(want, last);
    this.paint();
  }

  // Shows any arrangement, legal or not. `onPick` gets each clicked square.
  arrangeFree(map, onPick) {
    this.closePromotion();
    this.chess = new Chess();
    this.active = false;
    this.last = this.selected = null;
    this.marks = {};
    this.arrows = [];
    this.edit = { map, onPick };
    this.grade = null;
    this.arrange(new Map(Object.entries(map).map(([sq, p]) => [sq, (p < 'a' ? 'w' : 'b') + p.toUpperCase()])), null);
    this.paint();
  }

  arrange(want, last) {
    const free = [];
    const next = new Map();
    this.pieces.forEach((el, sq) => {
      if (want.get(sq) === el.dataset.piece) { next.set(sq, el); want.delete(sq); this.place(el, sq); } else free.push([sq, el]);
    });
    want.forEach((piece, sq) => {
      const same = free.filter(([, el]) => el.dataset.piece === piece);
      const pick = same.find(([from]) => last && from === last.slice(0, 2)) ?? same[0];
      let el;
      if (pick) { el = pick[1]; free.splice(free.indexOf(pick), 1); } else {
        el = document.createElement('div');
        const img = new Image();
        img.src = pieceSrc(piece);
        img.alt = '';
        img.draggable = false;
        el.append(img);
        el.dataset.piece = piece;
        this.layer.append(el);
      }
      this.place(el, sq);
      next.set(sq, el);
    });
    free.forEach(([, el]) => { el.classList.add('gone'); setTimeout(() => el.remove(), 160); });
    this.pieces = next;
  }

  mark(marks = {}, arrows = []) {
    this.marks = marks;
    this.arrows = arrows;
    this.paint();
  }

  // Adds the grade when it is known, without dropping a picked-up piece.
  setGrade(grade) {
    this.grade = this.last ? grade : null;
    this.stamp();
  }

  // The grade of the last move: a tint on its squares and a badge on the corner of the piece.
  stamp() {
    this.root.classList.toggle('graded', !!this.grade);
    this.badge.innerHTML = this.grade ? gradeIcon(this.grade) : '';
    if (!this.grade) return;
    this.root.style.setProperty('--grade', GRADES[this.grade].color);
    // Top right like chess.com, unless an arrow runs through that corner.
    const [x, y] = this.at(this.last.slice(2, 4));
    const spots = [[0.87, 0.09], [0.13, 0.09], [0.87, 0.87], [0.13, 0.87]].map(([a, b]) => [Math.min(7.8, Math.max(0.2, x + a)), Math.min(7.8, Math.max(0.22, y + b))]);
    const clear = ([a, b]) => this.arrows.every(({ uci }) => this.route(uci).every((q, i, all) => {
      if (!i) return true;
      const p = all[i - 1], d = [q[0] - p[0], q[1] - p[1]], t = Math.max(0, Math.min(1, ((a - p[0]) * d[0] + (b - p[1]) * d[1]) / (d[0] ** 2 + d[1] ** 2)));
      return Math.hypot(a - p[0] - t * d[0], b - p[1] - t * d[1]) > 0.42;
    }));
    const [a, b] = spots.find(clear) ?? spots[0];
    this.badge.style.left = `${a * 12.5}%`;
    this.badge.style.top = `${b * 12.5}%`;
  }

  paint() {
    this.stamp();
    const moves = this.selected ? this.chess.moves({ square: this.selected, verbose: true }) : [];
    const check = !this.edit && this.chess.inCheck() ? this.chess.findPiece({ type: 'k', color: this.chess.turn() })[0] : null;
    for (const sq in this.cells) {
      const cell = this.cells[sq];
      cell.classList.toggle('last', !!this.last && (sq === this.last.slice(0, 2) || sq === this.last.slice(2, 4)));
      cell.classList.toggle('sel', sq === this.selected);
      cell.classList.toggle('check', sq === check);
      cell.classList.toggle('cursor', this.keyboard === true && sq === this.cursor);
      const m = moves.find(x => x.to === sq);
      cell.classList.toggle('go', !!m && !m.captured);
      cell.classList.toggle('take', !!m?.captured);
      cell.dataset.mark = this.marks[sq] ?? '';
    }
    const drawn = JSON.stringify([this.arrows, this.flipped]);
    if (drawn !== this.drawn) this.overlay.replaceChildren(...this.arrows.map(({ uci, kind }, i) => this.arrow(uci, kind, i)));
    this.drawn = drawn;
    this.root.classList.toggle('live', this.active || !!this.edit);
  }

  // The corners an arrow runs through. A knight's arrow turns the way the knight does.
  route(uci) {
    const [a, b] = [uci.slice(0, 2), uci.slice(2, 4)].map(sq => this.at(sq).map(v => v + 0.5));
    const w = Math.abs(b[0] - a[0]), h = Math.abs(b[1] - a[1]);
    return w * h === 2 ? [a, h > w ? [a[0], b[1]] : [b[0], a[1]], b] : [a, b];
  }

  arrow(uci, kind, i) {
    const route = this.route(uci), [start, second] = route, end = route.at(-1), before = route.at(-2);
    const toward = (p, q, by) => { const d = Math.hypot(q[0] - p[0], q[1] - p[1]); return [p[0] + ((q[0] - p[0]) / d) * by, p[1] + ((q[1] - p[1]) / d) * by]; };
    const tail = toward(start, second, 0.3), tip = toward(end, before, 0.1), neck = toward(end, before, 0.4);
    const across = [(tip[1] - neck[1]) * 0.63, (neck[0] - tip[0]) * 0.63];
    const line = [tail, ...route.slice(1, -1), neck].map(p => p.join()).join(' ');
    const head = [tip, [neck[0] + across[0], neck[1] + across[1]], [neck[0] - across[0], neck[1] - across[1]]].map(p => p.join()).join(' ');
    const fade = (id, name) => {
      const el = svg('linearGradient', { id, class: name, gradientUnits: 'userSpaceOnUse', x1: tail[0], y1: tail[1], x2: neck[0], y2: neck[1] });
      el.append(svg('stop', { offset: 0, 'stop-opacity': 0.1 }), svg('stop', { offset: 0.6 }));
      return el;
    };
    const g = svg('g', { class: kind });
    g.append(fade(`rim${i}`, 'rim'), fade(`tail${i}`, ''), svg('polyline', { class: 'rim', points: line, stroke: `url(#rim${i})` }), svg('polygon', { class: 'rim', points: head }),
      svg('polyline', { points: line, stroke: `url(#tail${i})` }), svg('polygon', { points: head }));
    const back = toward(end, before, 0.35);
    g.style.setProperty('--from', `${back[0] - end[0]}px, ${back[1] - end[1]}px`);
    return g;
  }

  squareAt(x, y) {
    const r = this.layer.getBoundingClientRect();
    const c = Math.floor(((x - r.left) / r.width) * 8), w = Math.floor(((y - r.top) / r.height) * 8);
    if (c < 0 || c > 7 || w < 0 || w > 7) return null;
    return this.flipped ? FILES[7 - c] + (w + 1) : FILES[c] + (8 - w);
  }

  own(sq) {
    return this.chess.get(sq)?.color === this.chess.turn();
  }

  down(e) {
    if (e.target.closest('.promote')) return;
    if (this.keyboard) { this.keyboard = false; this.paint(); }
    if (e.button) return;
    const sq = this.squareAt(e.clientX, e.clientY);
    if (this.edit) { if (sq) this.edit.onPick(sq); return; }
    if (!sq) return;
    if (this.selected && sq !== this.selected && !this.own(sq)) { this.attempt(this.selected, sq); return; }
    if (!this.own(sq)) return;
    const again = this.selected === sq;
    this.selected = sq;
    this.paint();
    const el = this.pieces.get(sq);
    const rect = this.layer.getBoundingClientRect(), w = rect.width / 8, h = rect.height / 8;
    let moved = false;
    const move = ev => {
      if (!moved && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 5) return;
      moved = true;
      el.classList.add('held');
      el.style.transform = `translate(${ev.clientX - rect.left - w / 2}px, ${ev.clientY - rect.top - h / 2}px)`;

    };
    const stop = ev => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', stop);
      removeEventListener('pointercancel', stop);
      el.classList.remove('held');
      const to = ev.type === 'pointerup' && moved ? this.squareAt(ev.clientX, ev.clientY) : null;
      if (moved) {
        this.place(el, sq);
        if (to && to !== sq) this.attempt(sq, to);
      } else if (again) { this.selected = null; this.paint(); }
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', stop);
    addEventListener('pointercancel', stop);
  }

  key(e) {
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (step) {
      const [x, y] = this.at(this.cursor);
      const c = Math.min(7, Math.max(0, x + step[0])), r = Math.min(7, Math.max(0, y + step[1]));
      this.cursor = this.flipped ? FILES[7 - c] + (r + 1) : FILES[c] + (8 - r);
      const at = this.pieces.get(this.cursor)?.dataset.piece;
      const p = at && { color: at[0], type: at[1].toLowerCase() };
      this.say.textContent = `${this.cursor}, ${p ? `${side(p.color)} ${NAME[p.type]}` : 'empty'}`;
    } else if (e.key === 'Enter' || e.key === ' ') {
      if (this.edit) this.edit.onPick(this.cursor);
      else if (!this.active) return;
      else if (this.selected && this.selected !== this.cursor && !this.own(this.cursor)) this.attempt(this.selected, this.cursor);
      else this.selected = this.own(this.cursor) && this.selected !== this.cursor ? this.cursor : null;
    } else return;
    e.preventDefault();
    e.stopPropagation();
    this.keyboard = true;
    this.paint();
  }

  attempt(from, to) {
    const options = this.chess.moves({ square: from, verbose: true }).filter(m => m.to === to);
    this.selected = null;
    this.paint();
    if (!options.length) return;
    if (options.length > 1) this.promote(options);
    else this.onMove(toUci(options[0]));
  }

  promote(options) {
    this.closePromotion();
    const box = document.createElement('div');
    box.className = 'promote';
    const [x, y] = this.at(options[0].to);
    box.style.left = `${x * 12.5}%`;
    box.style[y === 0 ? 'top' : 'bottom'] = '0';
    for (const type of ['q', 'n', 'r', 'b']) {
      const m = options.find(o => o.promotion === type);
      const b = document.createElement('button');
      b.setAttribute('aria-label', `Promote to ${NAME[type]}`);
      b.innerHTML = `<img src="${pieceSrc(m.color + type.toUpperCase())}" alt="">`;
      b.onclick = () => { this.closePromotion(); this.onMove(toUci(m)); };
      box.append(b);
    }
    this.root.append(box);
    box.firstChild.focus();
  }

  closePromotion() {
    this.root.querySelector('.promote')?.remove();
  }
}
