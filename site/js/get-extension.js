// The button that offers the browser extension. The extension marks the page when it is there (extension/src/here.js).
const FEED = 'extension/updates.json';

export const newer = (a, b) => {
  const [x, y] = [a, b].map(v => v.split('.').map(Number));
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  return false;
};

export function browserKind(agent) {
  if (/Mobi|Android|iPhone|iPad/.test(agent)) return null;
  return /Firefox\//.test(agent) ? 'firefox' : /Chrome\//.test(agent) ? 'chromium' : null;
}

export async function offerExtension(button, dialog) {
  const kind = browserKind(navigator.userAgent), here = document.documentElement.dataset.extension;
  if (!kind) return;
  const feed = await fetch(FEED).then(r => (r.ok ? r.json() : null)).catch(() => null);
  const version = Object.values(feed?.addons ?? {})[0]?.updates?.at(-1)?.version;
  if (!/^\d+(\.\d+){1,2}$/.test(version ?? '') || (here && !newer(version, here))) return;
  button.textContent = here ? 'Update the extension' : 'Get the extension';
  button.hidden = false;
  const file = `extension/lvdvs-${version}`;
  const steps = kind === 'firefox'
    ? `<a class="btn main wide" href="${file}.xpi">${here ? 'Update' : 'Add to this browser'}</a><p class="quiet">Your browser asks before it installs. Updates come by themselves after that.</p>`
    : `<a class="btn main wide" href="${file}.zip" download>Download</a>
      <ol>${here ? '<li>Unpack it over the folder you used before.</li><li>Open <b>chrome://extensions</b> and press the reload arrow on LVDVS Review.</li>'
        : '<li>Unpack it into a folder you will keep.</li><li>Open <b>chrome://extensions</b> and turn on Developer mode.</li><li>Press <b>Load unpacked</b> and pick that folder.</li>'}</ol>
      <p class="quiet">Chromium browsers only update extensions from their store by themselves. Here, this button comes back when there is a new version.</p>`;
  dialog.innerHTML = `<h2 id="get-title" class="caps">${here ? 'Update' : 'Extension'}</h2>
    <p>Adds a Review in LVDVS button on chess.com, for games against people and bots. Not affiliated with Chess.com.</p>${steps}<button class="btn plain close" data-close>Close</button>`;
  button.addEventListener('click', () => dialog.showModal());
  dialog.addEventListener('click', e => { if (e.target === dialog || e.target.closest('[data-close]')) dialog.close(); });
}
