// Finds the finished game behind a click. Shared by the content script and the tests.
(() => {
  const ID = '(\\d+|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})';
  const LANG = '^(?:/[a-z]{2}(?:[-_][A-Za-z]{2})?)?';
  const REVIEW = new RegExp(`${LANG}/analysis/game/(live|daily)/${ID}(?:/(\\w+))?/?$`);
  const PAGE = new RegExp(`${LANG}/(?:analysis/)?(?:game/(live|daily)|(live|daily)/game|game)/${ID}(?:/\\w+)?/?$`);
  const TEXT = /^(?:game review|review game|see game review|start game review)$/i;

  const parse = href => { try { const u = new URL(href, 'https://www.chess.com'); return u.hostname === 'www.chess.com' ? u : null; } catch { return null; } };

  function reviewLink(href) {
    const url = parse(href);
    const m = url && REVIEW.exec(url.pathname);
    if (!m || m[3] === 'analysis' || (url.searchParams.get('tab') ?? 'review') !== 'review') return null;
    return { kind: m[1], id: m[2] };
  }

  function pageGame(href) {
    const url = parse(href);
    const m = url && PAGE.exec(url.pathname);
    return m ? { kind: m[1] ?? m[2] ?? null, id: m[3] } : null;
  }

  const isBotPage = href => /\/(?:computer|bots?)(?:\/|$)/.test(parse(href)?.pathname ?? '');

  const label = el => (el.getAttribute?.('aria-label') || el.textContent || '').replace(/\s+/g, ' ').trim();
  const isControl = el => el.matches?.('a, button, [role=button]');
  const readsReview = el => isControl(el) && TEXT.test((el.textContent || '').replace(/\s+/g, ' ').trim());
  const saysReview = el => isControl(el) && (TEXT.test(label(el)) || readsReview(el));

  // Links near the control, for pages whose own address has no game in it.
  function nearby(el) {
    for (let up = el.parentElement, i = 0; up && i < 8; up = up.parentElement, i++) {
      const games = new Map();
      for (const a of up.querySelectorAll('a[href]')) {
        const g = reviewLink(a.href) ?? pageGame(a.href);
        if (g) games.set(g.id, g);
      }
      if (games.size === 1) return [...games.values()][0];
      if (games.size > 1) return null;
    }
    return null;
  }

  function find(path, page) {
    for (const el of path.filter(n => n.nodeType === 1).slice(0, 8)) {
      if (!isControl(el)) continue;
      const linked = el.matches('a[href]') ? reviewLink(el.href) : null;
      if (linked) return { el, game: linked };
      if (saysReview(el)) {
        const game = pageGame(page) ?? nearby(el);
        return game ? { el, game } : null;
      }
      return null;
    }
    return null;
  }

  globalThis.lvdvsMatch = { reviewLink, pageGame, isBotPage, readsReview, saysReview, find };
})();
