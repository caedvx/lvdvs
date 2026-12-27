// What the language models cost, as OpenRouter reports it with every answer.
// One entry per run: { at, game, usd }, kept by a random id so synced devices can add theirs up.

export const newRun = (costs, game = null) => {
  const id = crypto.randomUUID().slice(0, 13);
  return { id, add(usd) { if (usd > 0) costs()[id] = { at: costs()[id]?.at ?? Date.now(), game: this.game, usd: (costs()[id]?.usd ?? 0) + usd }; }, game };
};

export const costOf = (costs, game) => Object.values(costs).reduce((sum, c) => sum + (c.game === game ? c.usd : 0), 0);

// Days, weeks from Monday and months follow the clock of this device.
export function totals(costs, now = new Date()) {
  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const week = new Date(day.getFullYear(), day.getMonth(), day.getDate() - ((day.getDay() + 6) % 7));
  const month = new Date(day.getFullYear(), day.getMonth(), 1);
  const list = Object.values(costs), since = t => list.reduce((sum, c) => sum + (c.at >= t ? c.usd : 0), 0);
  return { day: since(day), week: since(week), month: since(month), all: since(0), games: new Set(list.map(c => c.game).filter(Boolean)).size, first: list.length ? Math.min(...list.map(c => c.at)) : null };
}

export function money(usd) {
  if (!usd) return '0 cents';
  if (usd >= 1) return `$${usd.toFixed(2)}`;
  const c = usd * 100;
  return c < 0.001 ? 'under 0.001 cents' : `${c.toFixed(c < 0.1 ? 3 : c < 1 ? 2 : 1)} cents`;
}

export class CostPanel {
  constructor(dialog, { costs, synced, key }) {
    Object.assign(this, { dialog, costs, synced, key });
    dialog.addEventListener('click', e => { if (e.target === dialog || e.target.closest('[data-close]')) dialog.close(); });
  }

  async open() {
    this.draw();
    this.dialog.showModal();
    const q = await this.key();
    if (this.dialog.open) this.draw(q);
  }

  draw(q = null) {
    const t = totals(this.costs());
    const u = q?.usage;
    this.dialog.innerHTML = `<h2 id="costs-title" class="caps">AI costs</h2>
      <dl class="costs">${[['Today', t.day], ['This week', t.week], ['This month', t.month], ['All time', t.all]].map(([l, v]) => `<div><dt>${l}</dt><dd>${money(v)}</dd></div>`).join('')}</dl>
      <p>${t.first ? `${t.games} game${t.games === 1 ? '' : 's'}, counted since ${new Date(t.first).toLocaleDateString([], { dateStyle: 'medium' })}` : 'Nothing spent yet'}, ${this.synced() ? 'on all your synced devices' : 'in this browser'}.</p>
      ${u ? `<p class="quiet">Your whole key by OpenRouter's own count: ${money(u.month)} this month, ${money(u.all)} in total${u.left == null ? '' : `, ${money(u.left)} left of its limit`}.</p>` : ''}
      <button class="btn plain close" data-close>Close</button>`;
  }
}
