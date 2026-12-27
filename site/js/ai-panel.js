import { money, totals } from './costs.js';

// Everything about the AI in one place: the key, the free reviews and what it all cost.
export class AiPanel {
  constructor(dialog, options) {
    Object.assign(this, { dialog, ...options });
    dialog.addEventListener('click', e => {
      if (e.target === dialog || e.target.closest('[data-close]')) return dialog.close();
      if (e.target.closest('[data-drop]')) { this.drop(); this.draw(); this.changed(); }
    });
    dialog.addEventListener('submit', e => { e.preventDefault(); this.add(dialog.querySelector('#key').value.trim()); });
  }

  async open() {
    this.error = null;
    this.draw();
    if (!this.dialog.open) this.dialog.showModal();
    const q = await this.quota();
    if (this.dialog.open && q) this.draw(q);
  }

  async add(key) {
    this.error = await this.save(key);
    if (this.error) { this.draw(); this.dialog.querySelector('#key').focus(); } else { this.changed(); this.open(); }
  }

  draw(q = null) {
    const t = totals(this.costs()), u = q?.usage, k = this.key(), free = this.free();
    this.dialog.innerHTML = `<h2 id="ai-title" class="caps">AI coach</h2>
      ${k.any ? `<p>AI runs on ${k.own ? 'your OpenRouter key, kept in this browser' : 'the key on this computer'}. A game costs about $0.002.${k.own ? ' <button class="link" data-drop>Remove the key</button>' : ''}</p>` : `
      <p>${free == null ? 'AI can explain your key moves.' : `${free ? `${free} free AI review${free === 1 ? '' : 's'} left this month.` : 'Your free AI reviews are used up this month.'}`} With your own <a href="https://openrouter.ai/keys" target="_blank" rel="noopener">OpenRouter key</a> there is no limit, for about $0.002 a game.</p>
      <form class="name"><input id="key" type="password" aria-label="Your OpenRouter key" placeholder="Your OpenRouter key" autocomplete="off"><button class="btn main">Save</button></form>
      ${this.error ? `<p class="quiet warn" role="status">${this.error}</p>` : ''}`}
      ${t.first ? `<dl class="costs">${[['Today', t.day], ['This week', t.week], ['This month', t.month], ['All time', t.all]].map(([l, v]) => `<div><dt>${l}</dt><dd>${money(v)}</dd></div>`).join('')}</dl>
      <p class="quiet">${t.games} game${t.games === 1 ? '' : 's'} since ${new Date(t.first).toLocaleDateString([], { dateStyle: 'medium' })}, ${this.synced() ? 'on all your synced devices' : 'in this browser'}.</p>` : k.any ? '<p>Nothing spent here yet.</p>' : ''}
      ${u ? `<p class="quiet">OpenRouter counts ${money(u.all)} on this key in total${u.left == null ? '' : `, ${money(u.left)} left`}.</p>` : ''}
      <p class="quiet">The moves and engine facts go to OpenRouter, never your name.${k.any ? '' : ' Free reviews pass through the LVDVS server, which keeps a scrambled form of your IP address until the month ends to count them.'}</p>
      <button class="btn plain close" data-close>Close</button>`;
  }
}
