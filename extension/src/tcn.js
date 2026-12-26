// chess.com's move encoding: two characters a move, one per square, a1 to h8.
const SQUARES = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!?';
const PROMOTIONS = '{~}(^)[_]@#$';
const name = i => 'abcdefgh'[i % 8] + ((i >> 3) + 1);

export function decodeMove(pair) {
  const from = SQUARES.indexOf(pair[0]);
  let to = SQUARES.indexOf(pair[1]);
  let promotion;
  if (to < 0) {
    const p = PROMOTIONS.indexOf(pair[1]);
    if (p < 0) throw new Error(`Unknown move code ${pair}`);
    promotion = 'qnrb'[Math.floor(p / 3)];
    to = from + (from < 16 ? -8 : 8) + (p % 3) - 1;
  }
  if (from < 0 || to < 0 || to > 63) throw new Error(`Unknown move code ${pair}`);
  return { from: name(from), to: name(to), promotion };
}

// Plays the moves on `chess`. Some games store castling as king takes own rook.
export function playMoves(chess, codes) {
  if (codes.length % 2) throw new Error('Cut-off move list');
  for (let i = 0; i < codes.length; i += 2) {
    const m = decodeMove(codes.slice(i, i + 2));
    const king = chess.get(m.from), rook = chess.get(m.to);
    if (king?.type === 'k' && rook?.type === 'r' && rook.color === king.color) m.to = (m.to[0] > m.from[0] ? 'g' : 'c') + m.to[1];
    chess.move(m);
  }
}
