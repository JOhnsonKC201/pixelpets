// Anyone who can get an invite onto the feed (Google adds them on its own) writes
// these events. The ones that do not take up your time must not make Focus Guard
// hold your reminders, and their titles must not be able to spoof a toast.
const test = require('node:test');
const assert = require('node:assert');
const ical = require('node-ical');
const { eventsFrom } = require('../src/cal-worker.js');

const NOW = Date.parse('2026-03-02T09:00:00Z');

function feed(...events) {
  const body = events.map((e, i) => [
    'BEGIN:VEVENT', `UID:e${i}@test`, 'DTSTAMP:20260301T000000Z',
    'DTSTART:20260302T100000Z', 'DTEND:20260302T110000Z', ...e, 'END:VEVENT',
  ].join('\r\n')).join('\r\n');
  return ical.sync.parseICS(`BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//t//t//EN\r\n${body}\r\nEND:VCALENDAR\r\n`);
}

test('a normal event comes through', () => {
  const out = eventsFrom(feed(['SUMMARY:Standup']), NOW);
  assert.equal(out.length, 1);
  assert.equal(out[0].summary, 'Standup');
});

test('a cancelled event is not a meeting', () => {
  assert.deepStrictEqual(eventsFrom(feed(['SUMMARY:Gone', 'STATUS:CANCELLED']), NOW), []);
});

test('an event marked free still gets its reminder, flagged so Focus Guard skips it', () => {
  const out = eventsFrom(feed(['SUMMARY:Lunch', 'TRANSP:TRANSPARENT']), NOW);
  assert.equal(out.length, 1, 'the "in 10 min" nudge still has something to fire on');
  assert.equal(out[0].free, true);
  assert.equal(eventsFrom(feed(['SUMMARY:Standup']), NOW)[0].free, false);
});

test('an occurrence removed from a recurring meeting does not come back', () => {
  // Daily at 10:00 from 2 March; the 3 March one is excluded.
  const out = eventsFrom(feed(['SUMMARY:Daily', 'RRULE:FREQ=DAILY;COUNT=5', 'EXDATE:20260303T100000Z']), NOW);
  assert.deepStrictEqual(out.map((e) => new Date(e.start).toISOString()), ['2026-03-02T10:00:00.000Z']);
});

test('one cancelled occurrence of a recurring meeting is dropped, the rest stay', () => {
  const ics = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//t//t//EN',
    'BEGIN:VEVENT', 'UID:daily@test', 'DTSTAMP:20260301T000000Z', 'SUMMARY:Daily',
    'DTSTART:20260302T100000Z', 'DTEND:20260302T103000Z', 'RRULE:FREQ=DAILY;COUNT=5', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:daily@test', 'DTSTAMP:20260301T000000Z', 'SUMMARY:Daily',
    'RECURRENCE-ID:20260302T100000Z', 'DTSTART:20260302T100000Z', 'DTEND:20260302T103000Z',
    'STATUS:CANCELLED', 'END:VEVENT',
    'END:VCALENDAR', '',
  ].join('\r\n');
  const out = eventsFrom(ical.sync.parseICS(ics), NOW);
  assert.deepStrictEqual(out.map((e) => new Date(e.start).toISOString()), ['2026-03-03T10:00:00.000Z']);
});

// A daily 10:00 meeting with one occurrence edited on its own: the override's
// RECURRENCE-ID (the slot it replaces) and its new times.
function dailyWithOverride(recurrenceId, start, end, ...extra) {
  return ical.sync.parseICS([
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//t//t//EN',
    'BEGIN:VEVENT', 'UID:daily@test', 'DTSTAMP:20260301T000000Z', 'SUMMARY:Daily',
    'DTSTART:20260302T100000Z', 'DTEND:20260302T103000Z', 'RRULE:FREQ=DAILY;COUNT=5', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:daily@test', 'DTSTAMP:20260301T000000Z',
    `RECURRENCE-ID:${recurrenceId}`, `DTSTART:${start}`, `DTEND:${end}`, ...extra, 'END:VEVENT',
    'END:VCALENDAR', '',
  ].join('\r\n'));
}
const starts = (out) => out.map((e) => new Date(e.start).toISOString());

test('a rescheduled occurrence of a recurring meeting comes at its new time', () => {
  // Today's 10:00 was moved to 14:00-15:00 and renamed.
  const out = eventsFrom(dailyWithOverride('20260302T100000Z', '20260302T140000Z', '20260302T150000Z', 'SUMMARY:Daily (moved)'), NOW);
  assert.deepStrictEqual(starts(out), ['2026-03-02T14:00:00.000Z', '2026-03-03T10:00:00.000Z']);
  assert.equal(out[0].end, Date.parse('2026-03-02T15:00:00Z'));
  assert.equal(out[0].summary, 'Daily (moved)');
});

test('an occurrence moved to another day leaves and joins the window with it', () => {
  // Tomorrow's 10:00 moved to Friday: gone from the next 26 hours.
  const away = eventsFrom(dailyWithOverride('20260303T100000Z', '20260306T100000Z', '20260306T103000Z'), NOW);
  assert.deepStrictEqual(starts(away), ['2026-03-02T10:00:00.000Z']);
  // Wednesday's 10:00 pulled forward to this afternoon: it is coming up now.
  const near = eventsFrom(dailyWithOverride('20260304T100000Z', '20260302T160000Z', '20260302T163000Z'), NOW);
  assert.deepStrictEqual(starts(near), ['2026-03-02T10:00:00.000Z', '2026-03-02T16:00:00.000Z', '2026-03-03T10:00:00.000Z']);
});

test('a title loses bidi overrides and control characters', () => {
  const rlo = String.fromCodePoint(0x202E);
  const [ev] = eventsFrom(feed([`SUMMARY:Pay ${rlo}lanigiro`]), NOW);
  assert.equal(ev.summary, 'Pay lanigiro');
});
