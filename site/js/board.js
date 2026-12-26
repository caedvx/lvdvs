import { Chess } from '../vendor/chess.js';
import { NAME, side, toUci } from './coach.js';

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
    root.append(this.squares, this.layer, this.overlay, this.say);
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

  flip(to = !this.flipped) {
    this.flipped = to;
    this.label();
    this.pieces.forEach((el, sq) => this.place(el, sq));
    this.paint();
  }

  set(fen, { last = null, active = false, marks = {}, arrows = [] } = {}) {
    this.closePromotion();
    this.chess = new Chess(fen);
    this.active = active;
    this.last = last;
    this.marks = marks;
    this.arrows = arrows;
    this.selected = null;
    const want = new Map();
    for (const row of this.chess.board()) for (const p of row) if (p) want.set(p.square, p.color + p.type.toUpperCase());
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
        el = document.createElement('img');
        el.src = `vendor/pieces/${piece}.svg`;
        el.alt = '';
        el.draggable = false;
        el.dataset.piece = piece;
        this.layer.append(el);
      }
      this.place(el, sq);
      next.set(sq, el);
    });
    free.forEach(([, el]) => { el.classList.add('gone'); setTimeout(() => el.remove(), 160); });
    this.pieces = next;
    this.paint();
  }

  mark(marks = {}, arrows = []) {
    this.marks = marks;
    this.arrows = arrows;
    this.paint();
  }

  paint() {
    const moves = this.selected ? this.chess.moves({ square: this.selected, verbose: true }) : [];
    const check = this.chess.inCheck() ? this.chess.findPiece({ type: 'k', color: this.chess.turn() })[0] : null;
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
    this.overlay.replaceChildren(...this.arrows.map(({ uci, kind }) => this.arrow(uci, kind)));
    this.root.classList.toggle('live', this.active);
  }

  arrow(uci, kind) {
    const [x1, y1] = this.at(uci.slice(0, 2)).map(v => v + 0.5);
    const [x2, y2] = this.at(uci.slice(2, 4)).map(v => v + 0.5);
    const len = Math.hypot(x2 - x1, y2 - y1), dx = (x2 - x1) / len, dy = (y2 - y1) / len;
    const p = (along, across) => `${x1 + dx * along - dy * across},${y1 + dy * along + dx * across}`;
    const tip = len - 0.1, neck = tip - 0.38;
    return svg('polygon', { class: kind, points: [p(0.32, 0.075), p(neck, 0.075), p(neck, 0.21), p(tip, 0), p(neck, -0.21), p(neck, -0.075), p(0.32, -0.075)].join(' ') });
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
    if (!this.active || e.button) return;
    const sq = this.squareAt(e.clientX, e.clientY);
    if (!sq) return;
    if (this.selected && sq !== this.selected && !this.own(sq)) { this.attempt(this.selected, sq); return; }
    if (!this.own(sq)) return;
    const again = this.selected === sq;
    this.selected = sq;
    this.paint();
    const el = this.pieces.get(sq);
    const rect = this.layer.getBoundingClientRect(), cell = rect.width / 8;
    let moved = false;
    const move = ev => {
      if (!moved && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 5) return;
      moved = true;
      el.classList.add('held');
      el.style.transform = `translate(${ev.clientX - rect.left - cell / 2}px, ${ev.clientY - rect.top - cell / 2}px)`;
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
      const p = this.chess.get(this.cursor);
      this.say.textContent = `${this.cursor}, ${p ? `${side(p.color)} ${NAME[p.type]}` : 'empty'}`;
    } else if (e.key === 'Enter' || e.key === ' ') {
      if (!this.active) return;
      if (this.selected && this.selected !== this.cursor && !this.own(this.cursor)) this.attempt(this.selected, this.cursor);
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
      b.innerHTML = `<img src="vendor/pieces/${m.color}${type.toUpperCase()}.svg" alt="">`;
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
