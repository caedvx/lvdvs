import { LOWEST, SCALES, convert } from './rating.js';

export const span = c => (c.low <= LOWEST ? `Up to ${c.high}` : `${c.low} to ${c.high}`);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function graph(history) {
  if (history.length < 5 || new Set(history.map(h => h.at)).size < 3) return '';
  const r = history.map(h => h.r), low = Math.min(...r), high = Math.max(...r), room = Math.max(40, high - low) * 0.15, [a, b] = [low - room, high + room];
  const xy = r.map((v, i) => `${((i / (r.length - 1)) * 380).toFixed(1)},${(64 - ((v - a) / (b - a)) * 64).toFixed(1)}`);
  const day = h => new Date(h.at).toLocaleDateString([], { day: 'numeric', month: 'short' });
  return `<figure class="climb"><svg class="graph" viewBox="0 0 380 64" preserveAspectRatio="none" role="img" aria-label="Your level from ${Math.round(r[0])} to ${Math.round(r.at(-1))}, lowest ${Math.round(low)}, highest ${Math.round(high)}"><path class="area" d="M0,64L${xy.join('L')}L380,64Z"/><path class="line" d="M${xy.join('L')}"/></svg>
    <figcaption><span>${day(history[0])}</span><span>${day(history.at(-1))}</span></figcaption></figure>`;
}

// The player's level on every scale, in a dialog.
export class LevelPanel {
  constructor(dialog, options) {
    Object.assign(this, { dialog, ...options });
    dialog.addEventListener('click', e => { if (e.target === dialog || e.target.closest('[data-close]')) dialog.close(); });
  }

  async open() {
    this.draw();
    if (!this.dialog.open) this.dialog.showModal();
    if (await this.fresh() && this.dialog.open) this.draw();
  }

  draw() {
    const t = this.level(), close = '<button type="button" class="btn plain close" data-close>Close</button>';
    if (!t) {
      this.dialog.innerHTML = `<h2 id="level-title" class="caps">Your level</h2><p>Play a rated game here, or get your games from chess.com.</p>${close}`;
      return;
    }
    const rows = SCALES.slice(1).map(([key, name]) => [name, convert(key, t.r, t.rd)]), own = convert('rapid', t.r, t.rd);
    const moved = t.month ? `, ${t.month > 0 ? 'up' : 'down'} ${Math.abs(t.month)} in 30 days` : '';
    this.dialog.innerHTML = `<h2 id="level-title" class="caps">Your level</h2>
      <div class="level"><strong>${own.value}</strong><p><b>chess.com rapid</b><span>Likely ${span(own)}${moved}</span></p></div>
      ${graph(t.history)}
      ${rows.some(([, c]) => c?.rough) ? '<p class="quiet">The comparison covers 815 to 2430 chess.com rapid, so these are rough.</p>' : ''}
      <table class="scales"><thead><tr><th scope="col">Same strength on</th><th scope="col">About</th><th scope="col">Likely</th></tr></thead>
        <tbody>${rows.map(([name, c]) => `<tr><th scope="row">${name}</th>${c ? `<td><b>${c.rough ? '~' : ''}${c.value}</b></td><td>${span(c)}</td>` : '<td colspan="2">Not compared at this level</td>'}</tr>`).join('')}</tbody></table>
      <p class="quiet">${t.settled ? `From ${plural(t.count, 'game')}${this.anchored() ? ' and your chess.com rating' : ''}.` : `Only ${plural(t.count, 'game')} so far. It settles after five.`} Rated games here and games with a clock against people on chess.com count. An estimate, not an official rating. Scales compared by <a href="https://chessgoals.com/rating-comparison/" target="_blank" rel="noopener">ChessGoals</a>.</p>${close}`;
  }
}
