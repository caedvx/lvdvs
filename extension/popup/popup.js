import { HOST, cleanApp, getSettings } from '../src/settings.js';

const $ = id => document.getElementById(id);
let settings = await getSettings();
$('redirect').checked = settings.redirect;
$('player').value = settings.player;
$('app').value = settings.app;

async function update(patch) {
  settings = { ...settings, ...patch };
  await browser.storage.local.set({ settings });
}
$('redirect').addEventListener('change', e => update({ redirect: e.target.checked }));
$('player').addEventListener('input', e => update({ player: e.target.value.trim() }));
$('app').addEventListener('input', e => {
  const app = cleanApp(e.target.value);
  $('appError').hidden = !!app;
  e.target.setAttribute('aria-invalid', !app);
  if (app) update({ app });
});

$('access').hidden = await browser.permissions.contains(HOST);
$('grant').addEventListener('click', async () => { $('access').hidden = await browser.permissions.request(HOST); });
