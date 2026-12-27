import { fromPage, getGame, reviewUrl } from './chesscom.js';
import { getSettings } from './settings.js';

async function review({ game, names }, tab) {
  const { app, player } = await getSettings();
  await fetch(`${app}/review`, { mode: 'no-cors', credentials: 'omit', signal: AbortSignal.timeout(3000) }).catch(() => { throw new Error(`${app} is not running.`); });
  const found = game?.kind === 'page' ? fromPage(game) : await getGame((...a) => fetch(...a), game, { me: player, names });
  await browser.tabs.create({ url: reviewUrl(app, found), ...(tab ? { index: tab.index + 1, openerTabId: tab.id } : {}) });
  return { ok: true, source: found.source };
}

browser.runtime.onMessage.addListener((message, sender) => {
  if (message?.type !== 'review' || sender.id !== browser.runtime.id) return undefined;
  return review(message, sender.tab).catch(e => ({ ok: false, why: e.message }));
});
