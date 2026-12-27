// Runs in chess.com's own page, where the board keeps its game. Answers only when a game is over.
document.addEventListener('lvdvs-ask', e => {
  for (const el of document.querySelectorAll('wc-chess-board, chess-board')) {
    try {
      if (!['1-0', '0-1', '1/2-1/2'].includes(el.game.getResult())) continue;
      // The board forgets the player's side when a game ends, but still shows it from there.
      const game = e.detail === 'game' ? { pgn: String(el.game.getPGN()), side: el.classList.contains('flipped') ? 'b' : 'w' } : {};
      document.dispatchEvent(new CustomEvent('lvdvs-board', { detail: JSON.stringify(game) }));
      return;
    } catch {}
  }
});
