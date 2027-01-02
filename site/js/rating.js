// The player's level, worked out from their games on the chess.com rapid scale (Glicko-1).

// ChessGoals rating comparison, July 2026. Each row is the same player on every scale.
const COLUMNS = ['blitz', 'bullet', 'rapid', 'uscf', 'fide', 'lichessBlitz', 'lichessBullet', 'lichessRapid', 'lichessClassical'];
const TABLE = [
  [500, 550, 815, 925, null, 1090, 1060, 1290, 1505],
  [600, 615, 905, 1000, null, 1160, 1120, 1360, 1540],
  [700, 685, 995, 1075, null, 1225, 1180, 1425, 1575],
  [800, 760, 1085, 1150, null, 1290, 1240, 1490, 1610],
  [900, 840, 1170, 1220, null, 1360, 1305, 1555, 1650],
  [1000, 920, 1255, 1285, null, 1425, 1375, 1615, 1690],
  [1100, 1010, 1340, 1350, 1660, 1490, 1445, 1680, 1730],
  [1200, 1100, 1420, 1415, 1670, 1555, 1515, 1740, 1770],
  [1300, 1195, 1500, 1475, 1685, 1620, 1585, 1795, 1815],
  [1400, 1290, 1580, 1540, 1710, 1685, 1660, 1850, 1860],
  [1500, 1385, 1655, 1600, 1740, 1755, 1735, 1905, 1900],
  [1600, 1485, 1730, 1655, 1780, 1820, 1815, 1960, 1945],
  [1700, 1590, 1800, 1715, 1820, 1885, 1890, 2015, 1990],
  [1800, 1690, 1870, 1775, 1865, 1950, 1970, 2065, 2035],
  [1900, 1795, 1935, 1835, 1915, 2015, 2050, 2115, 2080],
  [2000, 1900, 1995, 1890, 1965, 2080, 2135, 2165, 2120],
  [2200, 2110, 2110, 2010, 2075, 2210, 2300, 2260, 2205],
  [2400, 2320, 2215, 2130, 2190, 2340, 2465, 2355, 2280],
  [2600, 2530, 2300, 2255, 2300, 2475, 2635, 2445, 2350],
  [2800, 2725, 2375, 2390, 2400, 2610, 2800, 2530, 2415],
  [3000, 2915, 2430, 2535, 2485, 2745, 2970, 2615, 2465],
];
// Half of the players lie within this many points of the table.
const SPREAD = { blitz: 115, bullet: 135, uscf: 120, fide: 75, lichessBlitz: 70, lichessBullet: 115, lichessRapid: 90, lichessClassical: 90 };
export const SCALES = [
  ['rapid', 'chess.com rapid'], ['blitz', 'chess.com blitz'], ['bullet', 'chess.com bullet'],
  ['lichessRapid', 'Lichess rapid'], ['lichessBlitz', 'Lichess blitz'], ['lichessBullet', 'Lichess bullet'], ['lichessClassical', 'Lichess classical'],
  ['uscf', 'US Chess'], ['fide', 'FIDE'],
];
const SIGMA = 1 / 0.6745, WIDE = 1.28;
export const LOWEST = 100;
export const FIRST_FIDE = 1340;

// Reads the table from one column to another. Past its ends the last two rows are extended.
function read(from, to, x) {
  const a = COLUMNS.indexOf(from), b = COLUMNS.indexOf(to);
  const rows = TABLE.filter(r => r[a] !== null && r[b] !== null);
  let i = rows.findIndex(r => r[a] >= x);
  i = Math.min(Math.max(i < 0 ? rows.length - 1 : i, 1), rows.length - 1);
  const [p, q] = [rows[i - 1], rows[i]];
  return p[b] + ((x - p[a]) * (q[b] - p[b])) / (q[a] - p[a]);
}
export const toRapid = (pool, rating) => (pool === 'rapid' ? rating : read(pool, 'rapid', rating));

const ends = [TABLE[0][2], TABLE.at(-1)[2]];
// What a rapid rating means on a scale, with the range that holds 8 of 10 players. Null where nothing is known.
export function convert(scale, r, rd) {
  if (scale === 'fide' && r < FIRST_FIDE) return null;
  const own = scale === 'rapid';
  const value = own ? r : read('rapid', scale, r), half = WIDE * Math.hypot(rd, own ? 0 : SPREAD[scale] * SIGMA);
  const show = x => Math.max(LOWEST, Math.round(x / 10) * 10);
  return { value: show(value), low: show(value - half), high: show(value + half), rough: !own && (r < ends[0] || r > ends[1]) };
}

// chess.com sorts by the time a game of 40 moves would take. Daily games and games without a clock have no pool.
export function poolOf(timeControl) {
  const m = /^(\d+)(?:\+(\d+(?:\.\d+)?))?$/.exec(timeControl ?? '');
  if (!m) return null;
  const s = Number(m[1]) + 40 * Number(m[2] ?? 0);
  return s < 180 ? 'bullet' : s < 600 ? 'blitz' : 'rapid';
}

const SCORE = { '1-0': 1, '0-1': 0, '1/2-1/2': 0.5 };
// What a game says about the player: { foe, rd, score }, or null when it does not count.
// Games against chess.com's bots have no clock, and practice games against Maia had help.
export function evidence(game) {
  const white = SCORE[game.result];
  if (white === undefined || !game.me) return null;
  const score = game.me === 'w' ? white : 1 - white;
  if (game.level) return game.rated ? { foe: game.level, rd: 150, score } : null;
  const pool = poolOf(game.timeControl), foe = game.me === 'w' ? game.blackElo : game.whiteElo;
  if (!pool || !foe || game.moves.length < 4 || (game.site && game.site !== 'chess.com')) return null;
  return { foe: toRapid(pool, foe), rd: Math.hypot(80, pool === 'rapid' ? 0 : SPREAD[pool] * SIGMA), score };
}

const START = { r: 700, rd: 350 }, FLOOR = 50, DRIFT = 200, DAY = 86400000;
const Q = Math.log(10) / 400;

export function update({ r, rd }, { foe, rd: foeRd, score }) {
  const g = 1 / Math.sqrt(1 + (3 * Q * Q * foeRd * foeRd) / Math.PI ** 2);
  const expected = 1 / (1 + 10 ** ((-g * (r - foe)) / 400));
  const precision = 1 / (rd * rd) + Q * Q * g * g * expected * (1 - expected);
  return { r: r + (Q * g * (score - expected)) / precision, rd: Math.max(FLOOR, Math.sqrt(1 / precision)) };
}
const rest = (s, days) => ({ r: s.r, rd: Math.min(START.rd, Math.sqrt(s.rd ** 2 + DRIFT * Math.max(0, days))) });

// The public rating from chess.com's player stats, as { r, rd, at }. Rapid first, then blitz, then bullet.
export function anchorFrom(stats) {
  for (const pool of ['rapid', 'blitz', 'bullet']) {
    const last = stats?.[`chess_${pool}`]?.last;
    if (!(last?.rating > 0) || !(last.date > 0)) continue;
    return { r: toRapid(pool, last.rating), rd: Math.max(FLOOR, Math.hypot(last.rd ?? 100, pool === 'rapid' ? 0 : SPREAD[pool] * SIGMA)), at: last.date * 1000 };
  }
  return null;
}

const ENOUGH = 5;
// The level now and after every game that counts. chess.com's own number, when known, replaces what came before it.
export function track(games, anchor = null, now = Date.now()) {
  const rows = games.map(g => ({ e: evidence(g), at: Date.parse(g.date), added: g.added ?? 0 })).filter(x => x.e && x.at <= now + DAY)
    .sort((a, b) => a.at - b.at || a.added - b.added);
  let s = START, time = null, count = 0, known = false;
  const history = [];
  const go = at => { if (time !== null) s = rest(s, (at - time) / DAY); time = Math.max(time ?? at, at); };
  const fix = () => { go(anchor.at); s = { r: anchor.r, rd: anchor.rd }; known = true; history.push({ at: anchor.at, r: s.r }); };
  for (const { e, at } of rows) {
    // A game holds only its date, so games from the day of the anchor are taken as already in it.
    if (anchor && !known && at > anchor.at) fix();
    go(at);
    s = update(s, e);
    count++;
    if (known || count >= ENOUGH) history.push({ at, r: s.r });
  }
  if (anchor && !known) fix();
  if (!count && !known) return null;
  s = rest(s, (now - time) / DAY);
  const old = history.findLast(h => h.at <= now - 30 * DAY);
  return { r: s.r, rd: s.rd, count, settled: known || count >= ENOUGH, month: old ? Math.round(s.r - old.r) : null, history };
}
