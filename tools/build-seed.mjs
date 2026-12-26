// node tools/build-seed.mjs games.pgn player
import { readFileSync, writeFileSync } from 'node:fs';
import { nodeEngine } from './engine-node.mjs';
import { analyseGame, readGame, splitPgn } from '../site/js/study.js';

const [file, player] = process.argv.slice(2);
if (!player) { console.error('usage: build-seed.mjs games.pgn player'); process.exit(2); }
const games = splitPgn(readFileSync(file, 'utf8')).map(p => readGame(p, player)).filter(g => g.me);
const book = JSON.parse(readFileSync(new URL('../site/data/openings.json', import.meta.url)));
const jobs = games.map((g, i) => i).sort((a, b) => games[b].moves.length - games[a].moves.length);
const done = [];
await Promise.all(Array.from({ length: 6 }, async () => {
  const engine = nodeEngine();
  while (jobs.length) {
    const i = jobs.shift();
    done[i] = await analyseGame(engine, games[i], { movetime: 150, recheck: 700, book });
  }
  engine.quit();
}));
writeFileSync(new URL('../private/seed.json', import.meta.url), JSON.stringify(done));
const drills = done.flatMap(g => g.drills);
const count = {};
drills.forEach(d => { count[d.theme] = (count[d.theme] ?? 0) + 1; });
console.log(`${done.length} games, ${drills.length} drills`, count);
