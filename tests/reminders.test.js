const test = require('node:test');
const assert = require('node:assert');
const { remindersDue } = require('../src/main/reminders');

// Local-time dates in early December 2026: Friday the 4th to Thursday the 10th.
const FRI = 4, SAT = 5, SUN = 6, MON = 7, TUE = 8, THU = 10;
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

// A long sleep skips the same minute on several days. Each reminder is due if
// ANY of those days matches its recurrence, and fires once, not once per day.

test('Friday evening to Monday morning: every reminder due on a skipped day fires, once', () => {
  const wake = at(MON, 9, 15);
  assert.strictEqual(wake.getDay(), 1, 'fixture: the wake is on a Monday');
  const r = [
    rem('daily', '08:30', 'daily'),
    rem('weekdays', '08:30', 'weekdays'),
    rem('mon', '08:30', 'weekly', { days: [1] }),
    rem('sat', '08:30', 'weekly', { days: [6] }),
    rem('tue', '08:30', 'weekly', { days: [2] }),
  ];
  assert.deepStrictEqual(dueIds(r, at(FRI, 18, 0), wake), ['daily', 'weekdays', 'mon', 'sat']);
});

test('a gap over weekdays only checks each skipped day, not just the first', () => {
  // Tuesday 18:00 to Thursday 09:15 skips Wednesday and Thursday 08:30.
  const r = [
    rem('weekdays', '08:30', 'weekdays'),
    rem('wed', '08:30', 'weekly', { days: [3] }),
    rem('thu', '08:30', 'weekly', { days: [4] }),
    rem('mon', '08:30', 'weekly', { days: [1] }),
  ];
  assert.deepStrictEqual(dueIds(r, at(TUE, 18, 0), at(THU, 9, 15)), ['weekdays', 'wed', 'thu']);
});

test('a gap over the weekend only fires what the weekend was due', () => {
  const r = [
    rem('daily', '08:30', 'daily'),
    rem('weekdays', '08:30', 'weekdays'),
    rem('sun', '08:30', 'weekly', { days: [0] }),
    rem('mon', '08:30', 'weekly', { days: [1] }),
  ];
  assert.deepStrictEqual(dueIds(r, at(SAT, 7, 0), at(SUN, 10, 0)), ['daily', 'sun']);
});

test('a gap longer than a day still fires today\'s own minute', () => {
  // 09:00 was skipped on Sunday, and it is 09:00 on Monday now.
  const r = [rem('weekdays', '09:00', 'weekdays')];
  assert.deepStrictEqual(dueIds(r, at(SAT, 9, 0, 10), at(MON, 9, 0, 30)), ['weekdays']);
});
