const test = require('node:test');
const assert = require('node:assert');
const { remindersDue } = require('../src/main/reminders');

// Local-time dates in early December 2026: Friday the 4th to Thursday the 10th.
const FRI = 4, MON = 7;
const at = (day, h, m, s = 0) => new Date(2026, 11, day, h, m, s);

// A reminder shaped the way config.normalize() leaves it.
const rem = (id, hhmm, recur, extra = {}) => ({ id, hhmm, message: id, recur, days: [], lastFired: '', ...extra });

// Ids of the reminders a tick at `now` fires, when the tick before it was at `last`.
const dueIds = (reminders, last, now) => remindersDue(reminders, now, last ? last.getTime() : 0).map((r) => r.id);

test('a reminder fires in its own minute', () => {
  const r = [rem('now', '08:30', 'daily'), rem('next', '08:31', 'daily')];
  assert.deepStrictEqual(dueIds(r, at(MON, 8, 29, 50), at(MON, 8, 30, 10)), ['now']);
});

test('the first tick after launch has nothing to catch up', () => {
  assert.deepStrictEqual(dueIds([rem('earlier', '08:30', 'daily')], null, at(MON, 9, 15)), []);
});

test('a stall within one day catches up the minutes it skipped, and only those', () => {
  // The 08:28 tick already handled 08:28; 08:29 to 08:31 were skipped; 08:32 is now.
  const r = ['08:28', '08:29', '08:31', '08:32', '08:33'].map((t) => rem(t, t, 'daily'));
  assert.deepStrictEqual(dueIds(r, at(MON, 8, 28, 40), at(MON, 8, 32, 10)), ['08:29', '08:31', '08:32']);
});

test('a once reminder slept through fires once, and never after it has fired', () => {
  const r = [rem('fresh', '08:30', 'once'), rem('spent', '08:30', 'once', { lastFired: '2026-12-3' })];
  assert.deepStrictEqual(dueIds(r, at(FRI, 18, 0), at(MON, 9, 15)), ['fresh']);
});
