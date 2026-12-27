// What the language model is told. The browser uses it with your own key, the server for the free reviews.
// Paid first: a whole game costs about $0.002. Without credit the free ones take over.
export const MODELS = [
  { id: 'z-ai/glm-5.3-flash', name: 'GLM 5.3 Flash', wait: 45000, paid: true },
  { id: 'xiaomi/mimo-v2.6-flash', name: 'MiMo 2.6 Flash', wait: 45000, paid: true },
  { id: 'prime-intellect/intellect-4:free', name: 'Intellect 4', wait: 60000 },
  { id: 'z-ai/glm-5.3:free', name: 'GLM 5.3', wait: 60000 },
  { id: 'particle-ai/particle-1:free', name: 'Particle 1', wait: 150000, slow: true },
];
export const CHUNK = 22;

const SYSTEM = `You are a chess coach going through a finished game with one of the players, a beginner rated about 500. "you" is that player, "they" is the opponent, in the facts and in your answer.
For each move, write "text": 1 to 3 short plain sentences that answer "what is the point of this move, and what should you have been thinking?". Connect the facts into a reason: link the move to what was attacked, guarded, threatened, or left undone in the moves around it. For a move of theirs, say what it means for you now: what to watch or what chance it gives you. For a slip or mistake, say what it overlooks and why the better move fixes that.
Rules:
- All chess claims must come from the facts. Never add a piece, square, threat, plan or move that is not there. A piece is only guarded or attacked if the facts say so.
- Talk about the position at that move. Pieces that move there later are not there yet.
- "does" is already shown to the reader beside your text, so do not repeat it. Add what it does not say.
- Never write percentages, "best move", "small slip", "big mistake" or "joins the game". No praise, no filler.
- If a move has "repeated_habit", the player keeps making this kind of mistake. End with one short sentence that names the check to do before moving.
- Explain terms simply. Say which piece, not only the square.
Example of good text: "Your e5 pawn had only this knight looking after it. Once it hops away, their knight on f3 can simply take the pawn. Capturing on d5 first would have kept things even."
Cover every move. Answer with JSON only: {"moves":[{"n":1,"text":"..."}]}`;

export const request = (model, facts) => ({ model: model.id, temperature: 0.4, reasoning: { effort: 'low' }, max_tokens: 9000, usage: { include: true },
  ...(model.paid ? { provider: { sort: 'price', max_price: { prompt: 0.3, completion: 0.6 } } } : {}),
  messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: JSON.stringify(facts) }] });
