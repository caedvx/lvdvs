// Puts the extension on the site: the signed Firefox file with the feed it updates from, and a zip for Chromium browsers.
//   node tools/build-extension.mjs <signed.xpi>
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = new URL('..', import.meta.url).pathname, out = join(root, 'site/extension'), xpi = process.argv[2];
if (!xpi) throw new Error('Give the signed .xpi.');
const { browser_specific_settings: { gecko }, ...manifest } = JSON.parse(readFileSync(join(root, 'extension/manifest.json')));
const { version } = manifest;
const signed = JSON.parse(execFileSync('bsdtar', ['-xOf', xpi, 'manifest.json'])).version;
if (signed !== version) throw new Error(`The .xpi is ${signed}, the manifest says ${version}.`);

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
copyFileSync(xpi, join(out, `lvdvs-${version}.xpi`));
const update = { version, update_link: `https://lvdvs.caedvx.com/extension/lvdvs-${version}.xpi`, update_hash: `sha256:${createHash('sha256').update(readFileSync(xpi)).digest('hex')}` };
writeFileSync(join(out, 'updates.json'), `${JSON.stringify({ addons: { [gecko.id]: { updates: [update] } } }, null, 2)}\n`);

const dir = mkdtempSync(join(tmpdir(), 'lvdvs-')), copy = join(dir, 'lvdvs-review');
try {
  cpSync(join(root, 'extension'), copy, { recursive: true });
  writeFileSync(join(copy, 'manifest.json'), `${JSON.stringify({ ...manifest, minimum_chrome_version: '121', background: { service_worker: 'src/background.js', type: 'module' } }, null, 2)}\n`);
  execFileSync('bsdtar', ['--format', 'zip', '--uid', '0', '--gid', '0', '-cf', resolve(out, `lvdvs-${version}.zip`), ...readdirSync(copy).filter((f) => !f.startsWith('.'))], { cwd: copy });
} finally { rmSync(dir, { recursive: true }); }
console.log(`Extension ${version} is in site/extension.`);
