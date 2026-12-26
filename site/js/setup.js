import { Chess, validateFen } from '../vendor/chess.js';

const other = c => (c === 'w' ? 'b' : 'w');

// Why a position can't be played, or null when it can.
export function problem(fen) {
  const v = validateFen(fen);
  if (!v.ok) {
    if (/king/.test(v.error)) return 'Each side needs exactly one king.';
    if (/pawn/.test(v.error)) return 'Pawns can\'t stand on the first or last row.';
    return 'That is not a chess position. A FEN looks like this: 8/8/4k3/8/8/3QK3/8/8 w - - 0 1';
  }
  const chess = new Chess(fen);
  const turn = chess.turn();
  if (chess.isAttacked(chess.findPiece({ type: 'k', color: other(turn) })[0], turn)) return 'The side that is not to move is in check. Change who moves first.';
  if (chess.isCheckmate()) return 'This is already checkmate.';
  if (chess.isStalemate()) return 'This is already stalemate: the side to move has no legal move.';
  if (chess.isGameOver()) return 'This is already a draw.';
  return null;
}

// Accepts a full FEN or one that stops after the side to move.
export function tidyFen(text) {
  const parts = String(text).trim().slice(0, 120).split(/\s+/);
  return [parts[0], /^[wb]$/.test(parts[1]) ? parts[1] : 'w', /^(-|[KQkq]{1,4})$/.test(parts[2]) ? parts[2] : '-', /^[a-h][36]$/.test(parts[3]) ? parts[3] : '-', /^\d+$/.test(parts[4]) ? parts[4] : '0', /^[1-9]\d*$/.test(parts[5]) ? parts[5] : '1'].join(' ');
}

export function placementToMap(fen) {
  const map = {};
  fen.split(' ')[0].split('/').forEach((row, r) => {
    let f = 0;
    for (const c of row) if (/\d/.test(c)) f += Number(c); else map['abcdefgh'[f++] + (8 - r)] = c;
  });
  return map;
}

// Castling stays allowed when king and rook stand on their first squares.
export function mapToFen(map, turn) {
  const rows = [];
  for (let r = 8; r >= 1; r--) {
    let row = '', gap = 0;
    for (const f of 'abcdefgh') {
      const p = map[f + r];
      if (!p) { gap++; continue; }
      row += (gap || '') + p;
      gap = 0;
    }
    rows.push(row + (gap || ''));
  }
  const rights = [['e1', 'K', 'h1', 'R', 'K'], ['e1', 'K', 'a1', 'R', 'Q'], ['e8', 'k', 'h8', 'r', 'k'], ['e8', 'k', 'a8', 'r', 'q']]
    .filter(([ks, k, rs, r]) => map[ks] === k && map[rs] === r).map(x => x[4]).join('');
  return `${rows.join('/')} ${turn} ${rights || '-'} - 0 1`;
}
