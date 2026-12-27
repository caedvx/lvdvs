(() => {
  const { find, readsReview, saysReview, isBotPage } = globalThis.lvdvsMatch;
  let takeOver = false;
  let passing = false;
  let busy = false;
  let queued = false;

  const read = s => { takeOver = s?.takeOver ?? false; };
  browser.storage.local.get('settings').then(r => read(r.settings));
  browser.storage.onChanged.addListener(c => { if (c.settings) read(c.settings.newValue); });

  const names = () => [...new Set([...document.querySelectorAll('a[href*="/member/"]')]
    .map(a => /\/member\/([\w-]{2,30})/.exec(a.href)?.[1]).filter(Boolean))].slice(0, 4);

  // Games against bots have no address to look up, so they are read from the board on the page.
  function boardGame() {
    for (const el of document.querySelectorAll('wc-chess-board, chess-board')) {
      try {
        const g = el.wrappedJSObject?.game;
        if (g && ['1-0', '0-1', '1/2-1/2'].includes(String(g.getResult()))) return { g, el };
      } catch {}
    }
    return null;
  }
  function readBoard() {
    const { g, el } = boardGame();
    // The board forgets the player's side when a game ends, but still shows it from there.
    const side = el.classList.contains('flipped') ? 'b' : 'w';
    return { kind: 'page', pgn: String(g.getPGN()), side };
  }

  // The game behind a review control. Their control only appears once a game is over.
  function target(path) {
    const hit = isBotPage(location.href) ? null : find(path, location.href);
    if (hit) return hit;
    const el = path.find(n => n.nodeType === 1 && n.matches('a, button, [role=button]'));
    return el && saysReview(el) && boardGame() ? { el, game: { kind: 'page' } } : null;
  }

  // chess.com's own review, exactly as if the extension were not there.
  function native(el, game) {
    if (el.isConnected) {
      passing = true;
      try { el.click(); } finally { passing = false; }
    } else if (game.id) location.assign(`/analysis/game/${game.kind ?? 'live'}/${game.id}?tab=review`);
  }

  async function open(el, game) {
    if (busy) return;
    busy = true;
    document.documentElement.style.cursor = 'progress';
    const slow = new Promise(r => setTimeout(r, 12000, { ok: false, why: 'timeout' }));
    const ask = async () => browser.runtime.sendMessage({ type: 'review', game: game.kind === 'page' ? readBoard() : game, names: names() });
    const result = await Promise.race([ask(), slow]).catch(e => ({ ok: false, why: String(e) }));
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
    const hit = own ? target([own.previousElementSibling].filter(Boolean)) : takeOver && target(e.composedPath());
    if (!hit) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    open(hit.el, hit.game);
  }, true);

  // Borrows the classes of chess.com's button, so it looks like one of theirs. Other controls, like
  // the row of move counts, only carry the name as a label: they count when there is no real button.
  function addButtons() {
    const all = [...document.querySelectorAll('a, button, [role=button]')].filter(el => !el.dataset.lvdvs && saysReview(el));
    const shown = all.filter(readsReview).some(el => el.getClientRects().length);
    const spots = shown ? all.filter(readsReview) : all;
    for (const b of document.querySelectorAll('[data-lvdvs]')) if (!spots.includes(b.previousElementSibling)) b.remove();
    for (const el of spots) {
      if (el.nextElementSibling?.dataset.lvdvs || !target([el])) continue;
      const b = document.createElement('button');
      b.type = 'button';
      if (readsReview(el)) b.className = el.className.replace(/\bcc-button-primary(?=_|\s|$)/, 'cc-button-secondary');
      else {
        b.className = document.querySelector('button[class*="cc-button-secondary"]')?.className ?? '';
        b.style.cssText = 'width: calc(100% - 32px); margin: 12px 16px 0;';
      }
      b.dataset.lvdvs = '1';
      b.textContent = 'LVDVS Game Review';
      el.after(b);
    }
  }

  function queue() {
    if (queued) return;
    queued = true;
    setTimeout(() => { queued = false; addButtons(); }, 250);
  }
  new MutationObserver(queue).observe(document, { childList: true, subtree: true });
  queue();
})();
