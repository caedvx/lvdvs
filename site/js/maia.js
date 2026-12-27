import { Chess } from '../vendor/chess.js';
import { toUci } from './coach.js';

// Maia-3 predicts what a human of a given rating plays. It always sees the
// board from the mover's side, so Black positions are flipped.
export const LEVELS = Array.from({ length: 13 }, (_, i) => 400 + i * 100);
// Maia counts in Lichess ratings. The line was fitted to 420 public chess.com rapid games, 400 to 1600:
// the setting that best predicts the players' moves and loses as much per move as they do.
export const maiaRating = elo => Math.round(1.05 * elo + 225);
const PIECES = 'PNBRQKpnbrqk';

export const flipMove = uci => uci[0] + (9 - uci[1]) + uci[2] + (9 - uci[3]) + (uci[4] ?? '');
const swapCase = c => (c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase());

export function boardTokens(fen) {
  const [placement, turn] = fen.split(' ');
  const flip = turn === 'b';
  const out = new Float32Array(64 * 12);
  placement.split('/').forEach((row, r) => {
    let file = 0;
    for (const c of row) {
      if (c >= '1' && c <= '8') { file += Number(c); continue; }
      const rank = flip ? r : 7 - r;
      out[(rank * 8 + file) * 12 + PIECES.indexOf(flip ? swapCase(c) : c)] = 1;
      file += 1;
    }
  });
  return out;
}

export function moveOdds(fen, logits, index) {
  const chess = new Chess(fen);
  const flip = chess.turn() === 'b';
  const moves = chess.moves({ verbose: true }).map(m => {
    const uci = toUci(m);
    return { uci, logit: logits[index[flip ? flipMove(uci) : uci]] };
  });
  const top = Math.max(...moves.map(m => m.logit));
  const sum = moves.reduce((s, m) => s + Math.exp(m.logit - top), 0);
  return moves.map(m => ({ uci: m.uci, p: Math.exp(m.logit - top) / sum })).sort((a, b) => b.p - a.p);
}

// Picks as often as real players do, minus the rare moves at the far tail.
export function pickMove(odds, random = Math.random, keep = 0.95) {
  const pool = [];
  let sum = 0;
  for (const o of odds) {
    pool.push(o);
    sum += o.p;
    if (sum >= keep) break;
  }
  let at = random() * sum;
  for (const o of pool) if ((at -= o.p) <= 0) return o.uci;
  return pool[0].uci;
}

export class Maia {
  // `part` is how much of the download is here, null when nothing is loading.
  constructor(changed = () => {}) {
    this.part = null;
    this.ready = false;
    this.changed = changed;
    this.waiting = new Map();
    this.id = 0;
    this.worker = new Worker('js/maia-worker.js');
    this.worker.onmessage = ({ data }) => {
      if (data.id == null) {
        this.ready = !!data.ready;
        this.part = data.part ?? null;
        return this.changed();
      }
      const job = this.waiting.get(data.id);
      this.waiting.delete(data.id);
      if (data.error) job?.reject(new Error(data.error));
      else job?.resolve(data.logits);
    };
    this.worker.onerror = () => {
      this.waiting.forEach(job => job.reject(new Error('The opponent could not start.')));
      this.waiting.clear();
    };
  }

  // True when a game can start without a download.
  async kept() {
    if (this.ready) return true;
    try {
      const store = await caches.open('lvdvs-maia-1');
      return (await store.keys()).length === 2;
    } catch { return false; }
  }

  load() {
    if (this.ready || this.part != null) return;
    this.part = 0;
    this.worker.postMessage({ load: true });
  }

  async odds(fen, rating, against) {
    this.load();
    this.index ??= fetch('vendor/maia/moves.json').then(r => r.json());
    const index = await this.index.catch(() => { this.index = null; throw new Error('The opponent could not be downloaded. Check your connection.'); });
    const logits = await new Promise((resolve, reject) => {
      this.waiting.set(++this.id, { resolve, reject });
      this.worker.postMessage({ id: this.id, tokens: boardTokens(fen), rating, against });
    });
    return moveOdds(fen, logits, index);
  }
}
