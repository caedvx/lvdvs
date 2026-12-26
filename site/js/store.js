const DAY = 86400000;
export const GAPS = [0, 1, 3, 7, 21];

export function schedule(state = { box: 0, seen: 0, clean: 0 }, clean, now = Date.now()) {
  const box = clean ? Math.min(state.box + 1, GAPS.length - 1) : 0;
  return { box, seen: state.seen + 1, clean: state.clean + (clean ? 1 : 0), due: now + GAPS[box] * DAY };
}

export function nextDrill(drills, progress, { theme = null, recent = [], now = Date.now() } = {}) {
  const pool = drills.filter(d => !theme || d.theme === theme);
  const ready = pool.filter(d => !progress[d.id] || progress[d.id].due <= now);
  const fresh = ready.filter(d => !recent.slice(-3).includes(d.id));
  const from = fresh.length ? fresh : ready;
  const rank = d => (progress[d.id] ? 0 : 1);
  return [...from].sort((a, b) => rank(a) - rank(b) || (progress[a.id]?.due ?? 0) - (progress[b.id]?.due ?? 0) || b.loss - a.loss)[0] ?? null;
}

const KEY = 'lvdvs';
const EMPTY = { player: '', rating: 600, color: 'w', stop: true, progress: {}, games: [], drills: [] };

export function load() {
  try { return { ...EMPTY, ...JSON.parse(localStorage.getItem(KEY)) }; } catch { return { ...EMPTY }; }
}

export function save(state) {
  try { localStorage.setItem(KEY, JSON.stringify(state)); return true; } catch { return false; }
}
