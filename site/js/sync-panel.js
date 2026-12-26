import { normal, show } from './sync.js';

const WHY = {
  offline: 'The sync server could not be reached. Your progress is safe here and goes up next time.',
  busy: 'The sync server is busy. Try again in a minute.',
  big: 'There is too much data to sync.',
  full: 'This browser has no room left for the synced data.',
  missing: 'Nothing is saved under that code. Check it and try again.',
  newer: 'Another device uses a newer version of LVDVS. Reload this page.',
  broken: 'The saved copy could not be read. Nothing here was changed.',
};
const ago = t => { const m = Math.round((Date.now() - t) / 60000); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : new Date(t).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }); };

export class SyncPanel {
  constructor(dialog, opener, sync, { now, changed }) {
    Object.assign(this, { dialog, opener, sync, now, changed, message: '', sure: false });
    opener.addEventListener('click', () => { this.message = ''; this.sure = false; this.draw(); dialog.showModal(); });
    dialog.addEventListener('click', e => {
      if (e.target === dialog) return dialog.close();
      const act = e.target.closest('[data-sync]')?.dataset.sync;
      if (act) this.act(act);
    });
    dialog.addEventListener('submit', e => { e.preventDefault(); this.join(dialog.querySelector('#code').value); });
    this.draw();
  }

  draw() {
    const s = this.sync.state(), error = WHY[this.sync.error];
    this.opener.dataset.state = !s ? 'off' : error ? 'wrong' : 'on';
    this.opener.setAttribute('aria-label', `Sync, ${!s ? 'off' : error ? 'problem' : 'on'}`);
    const typed = this.dialog.querySelector('#code')?.value ?? '';
    const line = this.message || (s && error) || '';
    const off = this.working ? 'disabled' : '';
    this.dialog.innerHTML = `<h2 id="sync-title" class="caps">Sync</h2>${s ? `
      <p>Enter this code on your other devices.</p>
      <div class="code"><output>${show(s.code)}</output><button class="btn" data-sync="copy">${this.copied ? 'Copied' : 'Copy'}</button></div>
      <p class="quiet">Keep the code to yourself: it opens your progress, and a lost code cannot be recovered.</p>
      <p class="quiet ${line ? 'warn' : ''}" role="status">${line || `Last synced ${ago(s.last)}.`}</p>
      ${this.sure ? `<p>Delete the copy on the server? Everything stays on your devices, but one that still syncs will upload it again.</p><div class="row"><button class="btn danger" data-sync="remove" ${off}>Delete copy</button><button class="btn plain" data-sync="keep">Keep it</button></div>`
        : `<div class="row"><button class="btn main" data-sync="now" ${off}>${this.working ? 'Syncing' : 'Sync now'}</button><button class="btn plain" data-sync="off" ${off}>Turn off here</button><button class="btn plain" data-sync="sure" ${off}>Delete copy</button></div>`}` : `
      <p>Same games, drills and coach text on every device. No account, just a code.</p>
      <button class="btn main wide" data-sync="create" ${off}>${this.working ? 'Connecting' : 'Make a code'}</button>
      <form class="name"><input id="code" class="mono" aria-label="Code from another device" placeholder="Code from another device" autocomplete="off" autocapitalize="characters" spellcheck="false"><button class="btn" ${off}>Join</button></form>
      <p class="quiet ${line ? 'warn' : ''}" role="status">${line || 'Encrypted in this browser, so the server cannot read it. Your OpenRouter key is never synced.'}</p>`}
      <button class="btn plain close" data-sync="close">Close</button>`;
    const field = this.dialog.querySelector('#code');
    if (field) field.value = typed;
  }

  async run(job) {
    if (this.working) return;
    this.working = true;
    this.message = '';
    this.draw();
    try { if (await job()) this.changed(); } catch (e) { this.message = WHY[e.code] ?? WHY.broken; }
    this.working = false;
    this.draw();
  }

  join(text) {
    const code = normal(text);
    if (code) return this.run(() => this.sync.join(code));
    this.message = 'A code has 16 letters and numbers.';
    this.draw();
    this.dialog.querySelector('#code').focus();
  }

  act(name) {
    if (name === 'create') this.run(() => this.sync.create());
    if (name === 'now') this.run(() => this.now());
    if (name === 'remove') this.run(() => this.sync.remove());
    if (name === 'off') { this.sync.off(); this.draw(); }
    if (name === 'sure' || name === 'keep') { this.sure = name === 'sure'; this.draw(); }
    if (name === 'close') this.dialog.close();
    if (name === 'copy') navigator.clipboard.writeText(show(this.sync.state().code)).then(() => {
      this.copied = true;
      this.draw();
      setTimeout(() => { this.copied = false; this.draw(); }, 1500);
    }, () => { this.message = 'Copying was blocked. Select the code and copy it by hand.'; this.draw(); });
  }
}
