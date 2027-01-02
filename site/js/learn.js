// What happens in a lesson, without the screen: the coach shows, the player tries, missed positions come again.

const own = { capture: ['capture'], ignored: ['ignored'], landed: ['landed'] };

// The player's own mistakes of this kind that are due or were never tried, costliest first, filled up with course positions.
export function pickYours(lesson, drills, habitOf, progress = {}, used = new Set(), n = 3, now = Date.now()) {
  const mine = drills.filter(d => own[lesson.habit]?.includes(habitOf(d)) && !used.has(d.id) && !(progress[d.id]?.due > now)).sort((a, b) => b.loss - a.loss).slice(0, n);
  return [...mine.map(d => ({ ...d, mine: true })), ...lesson.spare.slice(0, n - mine.length)];
}

export class Session {
  constructor(lesson, yours) {
    this.lesson = lesson;
    this.queue = [...lesson.show.map(s => ({ kind: 'show', ...s })), ...lesson.tries.map(p => ({ kind: 'try', ...p })), ...yours.map(p => ({ kind: p.mine ? 'mine' : 'try', ...p }))];
    this.at = 0;
    this.length = this.queue.length;
    this.total = lesson.tries.length + yours.length;
    this.first = 0;
  }

  get item() { return this.queue[this.at] ?? null; }
  get over() { return this.at >= this.queue.length; }
  // Repeats do not push the bar back. It waits just before the end.
  get part() { return this.over ? 1 : Math.min(this.at / this.length, .96); }

  // A position solved without seeing the answer is done. Anything else comes again at the end.
  solved(alone, clean) {
    const p = this.item;
    if (alone) { if (clean && !p.again) this.first++; } else this.queue.push({ ...p, again: true });
  }
  next() { this.at++; }
  back() { if (this.at && this.queue[this.at - 1].kind === 'show') this.at--; }
  result(now = Date.now()) { return { done: now, first: this.first, of: this.total }; }
}

// The first lesson that is not done, or null.
export const nextLesson = (units, learn) => [units].flat().flatMap(u => u.lessons).find(l => !learn[l.id]?.done) ?? null;

// After a lesson: on in the same unit, then whatever is still open.
export function following(units, id, learn) {
  const u = units.find(x => x.lessons.some(l => l.id === id)), at = u.lessons.findIndex(l => l.id === id);
  return nextLesson({ lessons: u.lessons.slice(at + 1) }, learn) ?? nextLesson(u, learn) ?? nextLesson(units, learn);
}

// Two devices: the newer result wins, and a game played on either counts.
export const mergeLearn = (a, b) => ({ ...((a.done ?? 0) - (b.done ?? 0) || (a.first ?? 0) - (b.first ?? 0)) >= 0 ? a : b, ...(a.played || b.played ? { played: true } : {}) });
