// When a reminder is due.
//
// The scheduler ticks about three times a minute, but timers do not run while
// the machine sleeps, so the next tick can land hours or days after the last
// one. Every whole minute in between was skipped, and a reminder set for one of
// them is caught up on the first tick after the wake.

const MINUTE = 60000;

const pad2 = (n) => String(n).padStart(2, '0');
const hhmmOf = (d) => `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;

// Is this reminder scheduled to fire on date d? (recurrence gate.)
function reminderDueOn(r, d) {
  const recur = r.recur || 'daily';
  if (recur === 'daily') return true;
  const dow = d.getDay();   // 0 Sun .. 6 Sat
  if (recur === 'weekdays') return dow >= 1 && dow <= 5;
  if (recur === 'weekly') return Array.isArray(r.days) && r.days.includes(dow);
  if (recur === 'once') return !r.lastFired;   // fire a single time, then never again
  return true;
}

/**
 * The reminders that should fire on the tick at `now`: those set for this
 * minute, plus those set for a minute the scheduler slept through.
 * @param {Array<{ hhmm: string, recur?: string, days?: number[], lastFired?: string }>} reminders
 * @param {Date} now
 * @param {number} lastTickAt  ms of the previous tick, 0 before the first one
 */
function remindersDue(reminders, now, lastTickAt) {
  const skipped = skippedMinutes(lastTickAt, now);
  const hhmm = hhmmOf(now);
  return reminders.filter((r) =>
    (r.hhmm === hhmm && reminderDueOn(r, now)) ||
    (skipped.get(r.hhmm) || []).some((d) => reminderDueOn(r, d)));
}

// Every whole minute after the last tick and before now, grouped by 'HH:MM'. A
// sleep longer than a day skips the same minute on several days (Friday evening
// to Monday morning skips 08:30 on Saturday, Sunday and Monday), and the
// recurrence gate has to see each of those days, not only the first.
function skippedMinutes(lastTickAt, now) {
  const skipped = new Map();   // 'HH:MM' -> [Date, ...]
  if (!lastTickAt) return skipped;
  for (let ms = lastTickAt + MINUTE; ms < now.getTime(); ms += MINUTE) {
    const d = new Date(ms);
    const k = hhmmOf(d);
    const days = skipped.get(k);
    if (days) days.push(d); else skipped.set(k, [d]);
  }
  return skipped;
}

module.exports = { reminderDueOn, remindersDue };
