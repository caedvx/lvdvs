import { Chess } from '../vendor/chess.js';
import { playMoves } from './tcn.js';

const START = new Chess().fen();
const quote = v => String(v).replace(/[\\"]/g, '').replace(/[\u0000-\u001f]/g, ' ');
const clock = tenths => {
  const s = tenths / 10;
  return `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${(s % 60).toFixed(1).padStart(4, '0')}`;
};

// Builds a PGN from /callback/<kind>/game/<id>. Unfinished games are dropped
// before their moves are looked at.
export function fromCallback(data, { kind, id, me = '' }) {
  const g = data?.game;
  if (g?.isFinished !== true) throw new Error('This game is not finished.');
  if (g.type !== 'chess') throw new Error(`Unsupported game type ${g.type}`);
  const h = g.pgnHeaders ?? {};
  const fen = h.FEN || g.initialSetup || START;
  const chess = new Chess(fen);
  playMoves(chess, g.moveList);
  const sans = chess.history();
  if (!sans.length) throw new Error('This game has no moves.');
  const times = g.isLiveGame ? String(g.moveTimestamps ?? '').split(',').map(Number) : [];
  // One entry a move, usually plus one for the clock when the game ended.
  const clocks = times.length - sans.length in [0, 1] && times.every(Number.isFinite) ? times.slice(0, sans.length) : null;
  const tags = { Event: h.Event, Site: 'Chess.com', Date: h.Date, White: h.White, Black: h.Black, Result: h.Result, WhiteElo: h.WhiteElo, BlackElo: h.BlackElo,
    TimeControl: h.TimeControl, Termination: h.Termination, Link: `https://www.chess.com/game/${kind}/${id}` };
  if (fen !== START) Object.assign(tags, { SetUp: '1', FEN: fen });
  const first = Number(fen.split(' ')[5]) || 1, blackStarts = fen.split(' ')[1] === 'b';
  const text = sans.map((san, i) => {
    const ply = i + (blackStarts ? 1 : 0), no = first + (ply >> 1);
    return `${ply % 2 ? `${no}...` : `${no}.`} ${san}${clocks ? ` {[%clk ${clock(clocks[i])}]}` : ''}`;
  }).join(' ');
  const pgn = `${Object.entries(tags).filter(([, v]) => v != null && v !== '').map(([k, v]) => `[${k} "${quote(v)}"]`).join('\n')}\n\n${text} ${h.Result ?? '*'}\n`;
  return { pgn, side: sideOf(h.White, h.Black, me) };
}

// A finished game read from the board on the page. Only the moves and a few names are kept.
export function fromPage({ pgn, side }) {
  if (typeof pgn !== 'string' || pgn.length > 200_000) throw new Error('The board gave no game.');
  const chess = new Chess();
  chess.loadPgn(pgn);
  const h = chess.getHeaders(), sans = chess.history();
  if (!['1-0', '0-1', '1/2-1/2'].includes(h.Result)) throw new Error('This game is not finished.');
  if (h.Variant && !/^(standard|chess)$/i.test(h.Variant)) throw new Error(`Unsupported game type ${h.Variant}`);
  if (!sans.length) throw new Error('This game has no moves.');
  const known = v => (v && !['null', 'undefined', '?'].includes(v) ? v : null);
  const clean = new Chess(h.FEN || START);
  for (const san of sans) clean.move(san);
  const tags = { Event: h.Event, Site: 'Chess.com', Date: h.Date, White: known(h.White) ?? 'Guest', Black: known(h.Black) ?? 'Guest', Result: h.Result, WhiteElo: known(h.WhiteElo), BlackElo: known(h.BlackElo), TimeControl: known(h.TimeControl) };
  for (const [k, v] of Object.entries(tags)) if (known(v)) clean.setHeader(k, quote(v));
  return { pgn: clean.pgn(), side: ['w', 'b'].includes(side) ? side : null, source: 'page' };
}

// Null when the name is unknown: LVDVS then goes by the name it has.
function sideOf(white, black, me) {
  const same = n => !!me && n?.toLowerCase() === me.toLowerCase();
  return same(white) ? 'w' : same(black) ? 'b' : null;
}

async function json(fetch, url, credentials) {
  const r = await fetch(url, { credentials, signal: AbortSignal.timeout(6000) });
  if (!r.ok) throw new Error(`${r.status} from ${new URL(url).pathname}`);
  return r.json();
}

async function viaCallback(fetch, { kind, id }, me) {
  let error;
  for (const k of kind ? [kind] : ['live', 'daily']) {
    try { return fromCallback(await json(fetch, `https://www.chess.com/callback/${k}/game/${id}`, 'include'), { kind: k, id, me }); } catch (e) { error = e; }
  }
  throw error;
}

// The archives only ever list finished games, newest month last.
async function viaArchive(fetch, { id }, me, names) {
  const wanted = g => g.url?.split('/').pop() === id || g.uuid === id;
  for (const name of [...new Set([me, ...names].filter(Boolean).map(n => n.toLowerCase()))].slice(0, 3)) {
    let archives;
    try { ({ archives } = await json(fetch, `https://api.chess.com/pub/player/${encodeURIComponent(name)}/games/archives`, 'omit')); } catch { continue; }
    for (const url of archives.slice(-3).reverse()) {
      if (!url.startsWith('https://api.chess.com/')) continue;
      const g = (await json(fetch, url, 'omit')).games.find(wanted);
      if (!g) continue;
      if (g.rules !== 'chess' || !g.pgn) throw new Error(`Unsupported game type ${g.rules}`);
      return { pgn: g.pgn, side: sideOf(g.white.username, g.black.username, me) };
    }
  }
  throw new Error('The game is not in the public archive yet.');
}

export async function getGame(fetch, game, { me = '', names = [] } = {}) {
  if (!/^[0-9a-f-]{1,36}$/.test(game?.id ?? '') || ![null, 'live', 'daily'].includes(game.kind ?? null)) throw new Error('Not a game address.');
  try {
    return { ...(await viaCallback(fetch, game, me)), source: 'callback' };
  } catch (e) {
    if (/not finished|Unsupported/.test(e.message)) throw e;
    return { ...(await viaArchive(fetch, game, me, names)), source: 'archive' };
  }
}

export const reviewUrl = (app, { pgn, side }) => `${app}/review#pgn=${encodeURIComponent(pgn)}${side ? `&side=${side}` : ''}`;
