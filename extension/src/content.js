(() => {
  const { find, saysReview } = globalThis.lvdvsMatch;
  let redirect = true;
  let passing = false;
  let busy = false;

  const read = s => { redirect = s?.redirect ?? true; };
  browser.storage.local.get('settings').then(r => read(r.settings));
  browser.storage.onChanged.addListener(c => { if (c.settings) read(c.settings.newValue); });

  const names = () => [...new Set([...document.querySelectorAll('a[href*="/member/"]')]
    .map(a => /\/member\/([\w-]{2,30})/.exec(a.href)?.[1]).filter(Boolean))].slice(0, 4);

  // chess.com's own review, exactly as if the extension were not there.
  function native(el, game) {
    if (el.isConnected) {
      passing = true;
      try { el.click(); } finally { passing = false; }
    } else location.assign(`/analysis/game/${game.kind ?? 'live'}/${game.id}?tab=review`);
  }

  async function open(el, game) {
    if (busy) return;
    busy = true;
    document.documentElement.style.cursor = 'progress';
    const slow = new Promise(r => setTimeout(r, 12000, { ok: false, why: 'timeout' }));
    const result = await Promise.race([browser.runtime.sendMessage({ type: 'review', game, names: names() }), slow]).catch(e => ({ ok: false, why: String(e) }));
    document.documentElement.style.cursor = '';
    busy = false;
    if (!result?.ok) {
      console.info('LVDVS Review: using chess.com instead.', result?.why ?? '');
      native(el, game);
    }
  }

  document.addEventListener('click', e => {
    if (passing || e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    const own = e.composedPath().find(n => n.dataset?.lvdvs);
    const hit = own ? find([own.previousElementSibling].filter(Boolean), location.href) : redirect && find(e.composedPath(), location.href);
    if (!hit) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    open(hit.el, hit.game);
  }, true);

  function addButtons() {
    for (const el of document.querySelectorAll('a, button, [role=button]')) {
      if (el.dataset.lvdvs || !saysReview(el) || el.nextElementSibling?.dataset.lvdvs || !find([el], location.href)) continue;
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.lvdvs = '1';
      b.textContent = 'Review in LVDVS';
      b.style.cssText = 'all:revert;box-sizing:border-box;min-height:40px;margin:6px 0;padding:0 14px;border:1px solid #ffffff38;border-radius:8px;background:#2f3135;color:#f1f2f2;font:600 14px/1.2 system-ui,sans-serif;cursor:pointer';
      if (el.offsetWidth > 160) b.style.width = `${el.offsetWidth}px`;
      el.after(b);
      const theirs = el.getBoundingClientRect(), ours = b.getBoundingClientRect();
      if (ours.top >= theirs.bottom - 2) b.style.marginLeft = `${theirs.left - ours.left}px`;
    }
    for (const b of document.querySelectorAll('[data-lvdvs]')) if (!b.previousElementSibling || !saysReview(b.previousElementSibling)) b.remove();
  }

  let queued = false;
  const queue = () => {
    if (queued) return;
    queued = true;
    setTimeout(() => { queued = false; addButtons(); }, 250);
  };
  new MutationObserver(queue).observe(document, { childList: true, subtree: true });
  queue();
})();
