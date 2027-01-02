// Compares the level LVDVS works out from results alone with the rating chess.com gives the same players.
// Usage: node tools/check-rating.mjs [players]. Uses chess.com's public data, one request at a time.
import { track } from '../site/js/rating.js';

const WANT = Number(process.argv[2] ?? 60), API = 'https://api.chess.com/pub/';
const get = async path => { const r = await fetch(path.startsWith('http') ? path : API + path, { headers: { 'User-Agent': 'chess-rating-check' } }).catch(() => null); return r?.ok ? r.json() : null; };
const until = Date.now() + 55_000;
const pool = (await Promise.all(['NO', 'NZ', 'IE', 'PT'].map(c => get(`country/${c}/players`)))).flatMap(x => x?.players ?? []);
const rows = { 5: [], 10: [], 20: [], 40: [] };
let seen = 0;
while (seen < WANT && Date.now() < until && pool.length) {
  const name = pool.splice(Math.floor(Math.random() * pool.length), 1)[0];
  const stats = await get(`player/${name}/stats`), now = stats?.chess_rapid?.last;
  if (!now || now.rating < 300 || now.rating > 1800 || now.rd > 90) continue;
  const list = [];
  for (const url of ((await get(`player/${name}/games/archives`))?.archives ?? []).slice(-4).reverse()) {
    list.push(...((await get(url))?.games ?? []).filter(g => g.rules === 'chess' && g.time_class === 'rapid' && g.rated).reverse());
    if (list.length >= 40) break;
  }
  if (list.length < 40) continue;
  seen++;
  const games = list.slice(0, 40).reverse().map((g, i) => {
    const me = g.white.username.toLowerCase() === name.toLowerCase() ? 'w' : 'b';
    return { date: new Date(g.end_time * 1000).toISOString().slice(0, 10), added: i, me, whiteElo: g.white.rating, blackElo: g.black.rating, timeControl: g.time_control, moves: Array(40),
      result: g.white.result === 'win' ? '1-0' : g.black.result === 'win' ? '0-1' : '1/2-1/2', truth: g[me === 'w' ? 'white' : 'black'].rating };
  });
  for (const n of Object.keys(rows)) {
    const part = games.slice(0, n), last = part.at(-1), t = track(part, null, Date.parse(last.date) + 1);
    if (t) rows[n].push({ off: t.r - last.truth, inside: Math.abs(t.r - last.truth) <= 1.28 * t.rd });
  }
}
console.log(`${seen} players`);
for (const [n, r] of Object.entries(rows)) {
  const size = r.map(x => Math.abs(x.off)).sort((a, b) => a - b);
  console.log(`${n} games: typical error ${Math.round(size[size.length >> 1])}, average ${Math.round(size.reduce((a, b) => a + b, 0) / size.length)}, lean ${Math.round(r.reduce((a, b) => a + b.off, 0) / r.length)}, inside the range ${Math.round((100 * r.filter(x => x.inside).length) / r.length)}%`);
}
