// node tools/build-openings.mjs <folder with a.tsv to e.tsv from github.com/lichess-org/chess-openings, CC0>
import { readFileSync, writeFileSync } from 'node:fs';
import { Chess } from '../site/vendor/chess.js';
import { bookKey } from '../site/js/grade.js';

const names = [], book = {};
for (const f of 'abcde') {
  for (const row of readFileSync(`${process.argv[2]}/${f}.tsv`, 'utf8').trim().split('\n').slice(1)) {
    const [, name, pgn] = row.split('\t');
    const chess = new Chess();
    chess.loadPgn(pgn);
    const moves = chess.history({ verbose: true });
    if (!names.includes(name)) names.push(name);
    moves.forEach((m, i) => {
      const k = bookKey(m.after);
      if (i === moves.length - 1) book[k] = names.indexOf(name); else book[k] ??= -1;
    });
  }
}
writeFileSync(new URL('../site/data/openings.json', import.meta.url), JSON.stringify({ names, book }));
console.log(names.length, 'names,', Object.keys(book).length, 'positions');
