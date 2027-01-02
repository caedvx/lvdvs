import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { Chess } from '../site/vendor/chess.js';
import { find, isLine, notThis } from '../site/js/structure.js';

const bare = (w, b) => `4k3/${b}/8/8/8/8/${w}/4K3 w - - 0 1`;
test('pawn words mean what players mean', () => {
  const fen = '4k3/pp3ppp/4p3/8/3P4/8/PP3PPP/4K3 w - - 0 1';
  assert.deepEqual(find('isolated w', fen), ['d4']);
  assert.deepEqual(find('isolated b', fen), []);
  assert.deepEqual(find('passed w', fen), []);
  assert.deepEqual(find('passed b', '6k1/p4ppp/1p6/8/P2p4/1P3P2/5KPP/8 b - - 0 1'), ['d4']);
  assert.deepEqual(find('backward b', '4k3/1p3ppp/p2p4/4p3/4P3/8/PPP2PPP/4K3 w - - 0 1'), ['d6']);
  assert.deepEqual(find('doubled w', bare('PPPP1PPP', 'pppppppp')), []);
});

test('an outpost is gone when a pawn can still chase', () => {
  assert.deepEqual(find('outposts w', '4k3/pp3ppp/3p4/4p3/4P3/8/PPP2PPP/4K3 w - - 0 1'), ['d5']);
  assert.deepEqual(find('outposts w', '4k3/ppp2ppp/3p4/4p3/4P3/8/PPP2PPP/4K3 w - - 0 1'), []);
  assert.deepEqual(find('outposts b', '4k3/ppp2ppp/8/4p3/4P3/3P4/PP3PPP/4K3 w - - 0 1'), ['d4']);
});

test('files: open has no pawn, half open one of theirs', () => {
  const fen = '6k1/pp3ppp/3p4/8/8/8/PP3PPP/3R2K1 w - - 0 1';
  assert.deepEqual([...new Set(find('open', fen).map(s => s[0]))], ['c', 'e']);
  assert.deepEqual([...new Set(find('halfOpen w', fen).map(s => s[0]))], ['d']);
  assert.match(notThis('halfOpen w', fen, 'c4'), /fully open/);
});

test('breaks, chains, majorities and open files at the king', () => {
  const french = '4k3/pp3ppp/4p3/2ppP3/3P4/8/PPP2PPP/4K3 w - - 0 1';
  assert.deepEqual(find('base w', french), ['d4']);
  assert.deepEqual(find('breaks b', french).sort(), ['f6']);
  assert.deepEqual(find('breaks w', french).sort(), ['b4', 'c4']);
  const wings = '6k1/pp3ppp/8/8/8/8/PPP2PP1/6K1 w - - 0 1';
  assert.deepEqual(find('majority w', wings).sort(), ['a2', 'b2', 'c2']);
  assert.deepEqual([...new Set(find('kingFiles w', wings).map(s => s[0]))], ['h']);
});

// Lessons for members are not in the repository, so this only runs where they are.
const dir = new URL('../private/lessons/', import.meta.url), all = 'abcdefgh'.split('').flatMap(f => [1, 2, 3, 4, 5, 6, 7, 8].map(r => f + r));
const units = existsSync(dir) ? readdirSync(dir).filter(f => /^unit-/.test(f)).map(f => JSON.parse(readFileSync(new URL(f, dir)))) : [];
const legal = (fen, uci) => {
  const f = fen.split(' '), c = new Chess(fen).get(uci.slice(0, 2))?.color;
  if (!c) return false;
  if (f[1] !== c) { f[1] = c; f[3] = '-'; }
  return new Chess(f.join(' ')).moves({ verbose: true }).some(m => m.from + m.to === uci.slice(0, 4));
};
test('every claim and answer in the units for members follows from the board', { skip: !units.length }, () => {
  const ids = new Set(), own = id => { assert.ok(!ids.has(id), `${id} twice`); ids.add(id); };
  for (const u of units) for (const l of u.lessons) {
    own(l.id);
    assert.ok(new Chess(l.play.fen).moves().length && l.rule && l.words?.length && l.spare, l.id);
    for (const [word, , rows] of l.words) assert.ok(rows.length === 3 && rows.every(r => /^([^*]\*?){5}$/.test(r)), `${l.id} ${word}`);
    for (const s of l.show) {
      new Chess(s.fen);
      if (s.is) assert.deepEqual(find(s.is[0], s.fen).sort(), s.is[1], s.text);
      for (const [uci] of s.arrows ?? []) assert.ok(legal(s.fen, uci), `${l.id}: ${s.text} ${uci}`);
    }
    for (const p of l.tries) {
      own(p.id);
      assert.ok(p.hint, p.id);
      if (p.kind === 'plan') {
        assert.equal(p.options.filter(o => o.good).length, 1, p.id);
        for (const m of [p.move, p.threat, ...p.options.map(o => o.move)]) if (m) assert.ok(legal(p.fen, m), `${p.id} ${m}`);
        continue;
      }
      const got = find(p.want, p.fen), most = isLine(p.want) ? 8 : p.most ?? 1;
      assert.ok(got.length && got.length <= most, `${p.id} ${p.want}: ${got}`);
      for (const s of all) if (!got.includes(s)) assert.ok(!/undefined/.test(notThis(p.want, p.fen, s)), `${p.id} ${s}`);
    }
  }
});
