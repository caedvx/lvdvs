import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Engine } from '../site/js/engine.js';

const bin = fileURLToPath(new URL('../site/vendor/stockfish/stockfish-19-lite-single.js', import.meta.url));

export function nodeEngine() {
  const child = spawn(process.execPath, [bin], { stdio: ['pipe', 'pipe', 'inherit'] });
  let rest = '';
  const engine = new Engine(text => child.stdin.write(text + '\n'));
  child.stdout.on('data', chunk => {
    const parts = (rest + chunk).split('\n');
    rest = parts.pop();
    parts.forEach(l => engine.receive(l));
  });
  engine.quit = () => child.kill();
  return engine;
}
