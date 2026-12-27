// Chromium has no `browser` by itself.
globalThis.browser ??= globalThis.chrome;

export const DEFAULTS = { takeOver: false, player: '', app: 'https://lvdvs.caedvx.com' };
export const HOST = { origins: ['https://www.chess.com/*'] };

export async function getSettings() {
  const { settings } = await browser.storage.local.get('settings');
  return { ...DEFAULTS, ...settings };
}

// https anywhere, plain http only on this computer.
export function cleanApp(text) {
  try {
    const u = new URL(text.trim());
    const local = ['127.0.0.1', 'localhost'].includes(u.hostname);
    return u.protocol === 'https:' || (u.protocol === 'http:' && local) ? u.origin : null;
  } catch {
    return null;
  }
}
