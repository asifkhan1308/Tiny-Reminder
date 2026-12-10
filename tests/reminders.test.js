const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../src/reminders.js');

// Fixed local time: Wednesday 2026-01-14 10:00.
const NOW = new Date(2026, 0, 14, 10, 0, 0, 0).getTime();
const at = (y, mo, d, h, mi) => new Date(y, mo, d, h, mi, 0, 0).getTime();

test('createReminder trims text and stores fields', () => {
  const r = T.createReminder({ text: '  drink   water ', dueAt: NOW + T.HOUR }, NOW);
  assert.equal(r.text, 'drink water');
  assert.equal(r.dueAt, NOW + T.HOUR);
  assert.equal(r.repeat, 'none');
  assert.equal(r.done, false);
  assert.equal(r.notifiedAt, null);
  assert.ok(r.id);
});

test('createReminder rejects empty text, bad dates, past times, bad repeat', () => {
  assert.throws(() => T.createReminder({ text: '   ', dueAt: NOW + T.HOUR }, NOW), /type what/);
  assert.throws(() => T.createReminder({ text: 'x'.repeat(201), dueAt: NOW + T.HOUR }, NOW), /under 200/);
  assert.throws(() => T.createReminder({ text: 'a', dueAt: 'nope' }, NOW), /valid date/);
  assert.throws(() => T.createReminder({ text: 'a', dueAt: NOW - 2 * T.MINUTE }, NOW), /already passed/);
  assert.throws(() => T.createReminder({ text: 'a', dueAt: NOW + T.HOUR, repeat: 'hourly' }, NOW), /Unknown repeat/);
});

test('createReminder allows the current minute (grace period)', () => {
  const r = T.createReminder({ text: 'now', dueAt: NOW - 30 * 1000 }, NOW);
  assert.ok(T.isDue(r, NOW));
});

test('ids are unique', () => {
  const ids = new Set(Array.from({ length: 500 }, () => T.createReminder({ text: 'a', dueAt: NOW + 1 }, NOW).id));
  assert.equal(ids.size, 500);
});

test('complete() finishes one-off reminders', () => {
  const r = T.createReminder({ text: 'a', dueAt: NOW }, NOW);
  const done = T.complete(r, NOW + 5);
  assert.equal(done.done, true);
  assert.equal(done.completedAt, NOW + 5);
  assert.equal(r.done, false, 'original is not mutated');
});

test('complete() moves daily reminders to the next day at the same time', () => {
  const r = T.createReminder({ text: 'a', dueAt: NOW, repeat: 'daily' }, NOW);
  const next = T.complete(r, NOW + T.MINUTE);
  assert.equal(next.done, false);
  assert.equal(next.notifiedAt, null);
  assert.equal(next.dueAt, at(2026, 0, 15, 10, 0));
});

test('daily reminders that were missed for days skip ahead to the future', () => {
  const r = { ...T.createReminder({ text: 'a', dueAt: NOW, repeat: 'daily' }, NOW) };
  const later = at(2026, 0, 20, 12, 0);
  assert.equal(T.complete(r, later).dueAt, at(2026, 0, 21, 10, 0));
});

test('weekdays repeat skips Saturday and Sunday', () => {
  const friday = at(2026, 0, 16, 9, 0);
  assert.equal(T.nextOccurrence(friday, 'weekdays', friday), at(2026, 0, 19, 9, 0)); // Monday
});

test('weekly repeat adds 7 days', () => {
  assert.equal(T.nextOccurrence(NOW, 'weekly', NOW), at(2026, 0, 21, 10, 0));
});

test('snooze pushes the time and resets notification', () => {
  const r = { ...T.createReminder({ text: 'a', dueAt: NOW }, NOW), notifiedAt: NOW };
  const s = T.snooze(r, 10, NOW);
  assert.equal(s.dueAt, NOW + 10 * T.MINUTE);
  assert.equal(s.notifiedAt, null);
  assert.equal(T.isDue(s, NOW), false);
});

test('reopen brings a done reminder back with a future time', () => {
  const r = T.complete(T.createReminder({ text: 'a', dueAt: NOW }, NOW), NOW);
  const o = T.reopen(r, NOW + T.HOUR);
  assert.equal(o.done, false);
  assert.ok(o.dueAt > NOW + T.HOUR);
});

test('dueToNotify returns only due, un-notified, not-done reminders', () => {
  const a = T.createReminder({ text: 'due', dueAt: NOW }, NOW);
  const b = { ...T.createReminder({ text: 'notified', dueAt: NOW }, NOW), notifiedAt: NOW };
  const c = T.createReminder({ text: 'future', dueAt: NOW + T.HOUR }, NOW);
  const d = T.complete(T.createReminder({ text: 'done', dueAt: NOW }, NOW), NOW);
  assert.deepEqual(T.dueToNotify([a, b, c, d], NOW).map((r) => r.text), ['due']);
});

test('groupReminders sorts into due / upcoming / done', () => {
  const list = [
    T.createReminder({ text: 'later', dueAt: NOW + 2 * T.HOUR }, NOW),
    T.createReminder({ text: 'soon', dueAt: NOW + T.HOUR }, NOW),
    T.createReminder({ text: 'now', dueAt: NOW }, NOW),
    T.complete(T.createReminder({ text: 'finished', dueAt: NOW }, NOW), NOW),
  ];
  const g = T.groupReminders(list, NOW);
  assert.deepEqual(g.due.map((r) => r.text), ['now']);
  assert.deepEqual(g.upcoming.map((r) => r.text), ['soon', 'later']);
  assert.deepEqual(g.done.map((r) => r.text), ['finished']);
});

test('formatRelative', () => {
  assert.equal(T.formatRelative(NOW + 10 * 1000, NOW), 'in a moment');
  assert.equal(T.formatRelative(NOW - 10 * 1000, NOW), 'just now');
  assert.equal(T.formatRelative(NOW + 5 * T.MINUTE, NOW), 'in 5 min');
  assert.equal(T.formatRelative(NOW - 5 * T.MINUTE, NOW), '5 min ago');
  assert.equal(T.formatRelative(NOW + 90 * T.MINUTE, NOW), 'in 1 h 30 min');
  assert.equal(T.formatRelative(NOW + 8 * T.HOUR, NOW), 'in 8 h');
  assert.equal(T.formatRelative(NOW + T.DAY, NOW), 'in 1 day');
  assert.equal(T.formatRelative(NOW - 3 * T.DAY, NOW), '3 days ago');
});

test('local input value round-trips', () => {
  const v = T.toLocalInputValue(NOW);
  assert.equal(v, '2026-01-14T10:00');
  assert.equal(T.fromLocalInputValue(v), NOW);
  assert.ok(Number.isNaN(T.fromLocalInputValue('')));
});

test('presets', () => {
  assert.equal(T.presetTime('5m', NOW), NOW + 5 * T.MINUTE);
  assert.equal(T.presetTime('1h', NOW), NOW + T.HOUR);
  assert.equal(T.presetTime('tonight', NOW), at(2026, 0, 14, 20, 0));
  assert.equal(T.presetTime('tonight', at(2026, 0, 14, 21, 0)), at(2026, 0, 15, 20, 0));
  assert.equal(T.presetTime('tomorrow', NOW), at(2026, 0, 15, 9, 0));
  for (const p of T.PRESETS) assert.ok(T.presetTime(p.id, NOW) > NOW);
});

test('parseStored survives garbage and drops invalid / duplicate items', () => {
  assert.deepEqual(T.parseStored(null), []);
  assert.deepEqual(T.parseStored('{not json'), []);
  assert.deepEqual(T.parseStored('"string"'), []);
  const good = T.createReminder({ text: 'ok', dueAt: NOW + 1 }, NOW);
  const raw = JSON.stringify({ version: 1, reminders: [good, good, { id: 'x' }, null, { ...good, id: 'y', repeat: 'bad' }] });
  const parsed = T.parseStored(raw);
  assert.equal(parsed.length, 1);
  assert.deepEqual(parsed[0], good);
});

test('serialize / parseStored round-trip', () => {
  const list = [T.createReminder({ text: 'a', dueAt: NOW + 1, repeat: 'weekly' }, NOW)];
  assert.deepEqual(T.parseStored(T.serialize(list)), list);
});

test('hashId is stable, positive and fits a 32-bit int after *10 + k', () => {
  assert.equal(T.hashId('abc'), T.hashId('abc'));
  for (let i = 0; i < 1000; i++) {
    const h = T.hashId(Math.random().toString(36));
    assert.ok(h >= 0 && h * 10 + 9 < 2 ** 31);
  }
});

test('plannedNotifications: one-off future, repeating multiple, skips done and past', () => {
  const once = T.createReminder({ text: 'once', dueAt: NOW + T.HOUR }, NOW);
  const daily = T.createReminder({ text: 'daily', dueAt: NOW + T.HOUR, repeat: 'daily' }, NOW);
  const done = T.complete(T.createReminder({ text: 'done', dueAt: NOW + T.HOUR }, NOW), NOW);
  const past = T.createReminder({ text: 'past', dueAt: NOW }, NOW);
  const plan = T.plannedNotifications([once, daily, done, past], NOW, 3);
  assert.deepEqual(plan.map((p) => p.text), ['once', 'daily', 'daily', 'daily']);
  const d = plan.filter((p) => p.text === 'daily');
  assert.equal(d[1].at, at(2026, 0, 15, 11, 0));
  assert.equal(d[2].at, at(2026, 0, 16, 11, 0));
  assert.equal(new Set(plan.map((p) => p.id)).size, plan.length);
});

test('plannedNotifications: a due repeating reminder still schedules its future times', () => {
  const r = T.createReminder({ text: 'w', dueAt: NOW, repeat: 'weekly' }, NOW);
  const plan = T.plannedNotifications([r], NOW + 1, 2);
  assert.deepEqual(plan.map((p) => p.at), [at(2026, 0, 21, 10, 0)]);
});
