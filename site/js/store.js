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
const EMPTY = { player: '', elo: 500, color: 'w', stop: true, live: 'grades', habit: '', look: '', progress: {}, games: [], drills: [], notes: {}, costs: {}, learn: {}, set: 0, key: '', coached: false, member: '', rated: false, auto: true, anchor: null };

const byDate = (a, b) => (b.date ?? '').localeCompare(a.date ?? '') || (b.added ?? 0) - (a.added ?? 0) || (a.id < b.id ? 1 : -1);

// Newest first, within what a browser can hold. The same data always comes out the same.
export function arrange(data) {
  const games = [...data.games].sort(byDate).slice(0, 300);
  const notes = Object.fromEntries(games.filter(g => data.notes[g.id]).slice(0, 120).map(g => [g.id, data.notes[g.id]]));
  return { ...data, games, notes, drills: [...data.drills].sort(byDate).slice(0, 300) };
}

export function load() {
  try {
    const s = { ...EMPTY, ...JSON.parse(localStorage.getItem(KEY)) };
    delete s.rating;
    return s;
  } catch { return { ...EMPTY }; }
}

export function save(state) {
  try { localStorage.setItem(KEY, JSON.stringify(state)); return true; } catch { return false; }
}
