import { fromPage, getGame, reviewUrl } from './chesscom.js';
import { getSettings } from './settings.js';

async function review({ game, names }, tab) {
  const { app, player } = await getSettings();
  await fetch(`${app}/review`, { mode: 'no-cors', credentials: 'omit', signal: AbortSignal.timeout(3000) }).catch(() => { throw new Error(`${app} is not running.`); });
  const found = game?.kind === 'page' ? fromPage(game) : await getGame((...a) => fetch(...a), game, { me: player, names });
  await browser.tabs.create({ url: reviewUrl(app, found), ...(tab ? { index: tab.index + 1, openerTabId: tab.id } : {}) });
  return { ok: true, source: found.source };
}

// Not every browser waits for a returned promise, so the answer goes back by hand.
browser.runtime.onMessage.addListener((message, sender, answer) => {
  if (message?.type !== 'review' || sender.id !== browser.runtime.id) return false;
  review(message, sender.tab).catch(e => ({ ok: false, why: e.message })).then(answer);
  return true;
});
