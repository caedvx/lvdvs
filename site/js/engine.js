export const winChance = cp => 100 / (1 + Math.exp(-0.00368208 * cp));

const mateCp = n => (n > 0 ? 10000 - n * 10 : -10000 - n * 10);

export class Engine {
  constructor(send) {
    this.send = send;
    this.queue = [];
    this.job = null;
    this.ready = false;
    this.multipv = 1;
    send('uci');
    send('isready');
  }

  receive(text) {
    for (const line of String(text).split('\n')) this.line(line.trim());
  }

  line(line) {
    if (line === 'readyok') {
      this.ready = true;
      this.next();
      return;
    }
    if (!this.job) return;
    if (line.startsWith('bestmove')) {
      const { resolve, lines } = this.job;
      this.job = null;
      const found = lines.filter(Boolean);
      resolve({ ...found[0], best: line.split(' ')[1], lines: found });
      this.next();
      return;
    }
    const m = line.match(/^info depth (\d+) .*?score (cp|mate) (-?\d+)(.*?) pv (.+)$/);
    if (!m || /bound/.test(m[4])) return;
    const rank = Number(line.match(/ multipv (\d+)/)?.[1] ?? 1) - 1;
    const n = Number(m[3]);
    const mate = m[2] === 'mate' ? n : null;
    this.job.lines[rank] = { depth: Number(m[1]), cp: mate === null ? n : mateCp(n), mate, pv: m[5].split(' ') };
  }

  search(fen, { movetime = 300, multipv = 1 } = {}) {
    return new Promise(resolve => {
      this.queue.push({ fen, movetime, multipv, resolve, lines: [] });
      this.next();
    });
  }

  // Ends the running search early; its promise still resolves with what it has.
  hurry() {
    if (this.job) this.send('stop');
  }

  next() {
    if (!this.ready || this.job || !this.queue.length) return;
    this.job = this.queue.shift();
    if (this.job.multipv !== this.multipv) {
      this.multipv = this.job.multipv;
      this.send(`setoption name MultiPV value ${this.multipv}`);
    }
    this.send(`position fen ${this.job.fen}`);
    this.send(`go movetime ${this.job.movetime}`);
  }
}

export function browserEngine() {
  const worker = new Worker('vendor/stockfish/stockfish-19-lite-single.js');
  const engine = new Engine(text => worker.postMessage(text));
  worker.onmessage = e => engine.receive(e.data);
  engine.failed = new Promise(resolve => { worker.onerror = resolve; });
  return engine;
}
