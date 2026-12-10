/*
 * Tiny Reminder — core logic.
 * Pure functions only (no DOM, no storage), so everything here is unit-tested.
 * Works as a classic <script> (exposes window.TinyReminder) and as a Node module.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TinyReminder = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const MINUTE = 60 * 1000;
  const HOUR = 60 * MINUTE;
  const DAY = 24 * HOUR;
  const MAX_TEXT = 200;
  const REPEATS = ['none', 'daily', 'weekdays', 'weekly'];
  const REPEAT_LABELS = { none: 'Once', daily: 'Every day', weekdays: 'Weekdays', weekly: 'Every week' };
  // Lets the user pick "this minute" in a minute-precision picker without being rejected.
  const PAST_GRACE = MINUTE;

  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  function cleanText(text) {
    const clean = String(text == null ? '' : text).trim().replace(/\s+/g, ' ');
    if (!clean) throw new Error('Please type what you want to be reminded about.');
    if (clean.length > MAX_TEXT) throw new Error('Keep it under ' + MAX_TEXT + ' characters.');
    return clean;
  }

  function cleanDue(dueAt, now) {
    const due = typeof dueAt === 'number' ? dueAt : Date.parse(dueAt);
    if (!Number.isFinite(due)) throw new Error('Please pick a valid date and time.');
    if (due < now - PAST_GRACE) throw new Error('That time has already passed. Pick a time in the future.');
    return due;
  }

  function cleanRepeat(repeat) {
    const r = repeat || 'none';
    if (!REPEATS.includes(r)) throw new Error('Unknown repeat option: ' + r);
    return r;
  }

  function createReminder(input, now) {
    now = now == null ? Date.now() : now;
    return {
      id: uid(),
      text: cleanText(input.text),
      dueAt: cleanDue(input.dueAt, now),
      repeat: cleanRepeat(input.repeat),
      done: false,
      notifiedAt: null,
      completedAt: null,
      createdAt: now,
    };
  }

  function updateReminder(reminder, input, now) {
    now = now == null ? Date.now() : now;
    return Object.assign({}, reminder, {
      text: cleanText(input.text),
      dueAt: cleanDue(input.dueAt, now),
      repeat: cleanRepeat(input.repeat),
      done: false,
      notifiedAt: null,
      completedAt: null,
    });
  }

  function addDaysLocal(ms, days) {
    // setDate keeps the same wall-clock time across DST changes (unlike adding 24h).
    const d = new Date(ms);
    d.setDate(d.getDate() + days);
    return d.getTime();
  }

  function isWeekend(ms) {
    const day = new Date(ms).getDay();
    return day === 0 || day === 6;
  }

  /** Next time a repeating reminder fires that is strictly after `now`. */
  function nextOccurrence(dueAt, repeat, now) {
    if (repeat === 'none') return dueAt;
    let next = dueAt;
    let guard = 0;
    do {
      if (repeat === 'weekly') next = addDaysLocal(next, 7);
      else {
        next = addDaysLocal(next, 1);
        if (repeat === 'weekdays') while (isWeekend(next)) next = addDaysLocal(next, 1);
      }
      guard++;
    } while (next <= now && guard < 5000);
    return next;
  }

  /** Mark done. Repeating reminders move on to their next time instead. */
  function complete(reminder, now) {
    now = now == null ? Date.now() : now;
    if (reminder.repeat === 'none') {
      return Object.assign({}, reminder, { done: true, completedAt: now });
    }
    return Object.assign({}, reminder, {
      dueAt: nextOccurrence(reminder.dueAt, reminder.repeat, now),
      notifiedAt: null,
    });
  }

  function reopen(reminder, now) {
    now = now == null ? Date.now() : now;
    const dueAt = reminder.dueAt > now ? reminder.dueAt : now + 10 * MINUTE;
    return Object.assign({}, reminder, { done: false, completedAt: null, notifiedAt: null, dueAt: dueAt });
  }

  function snooze(reminder, minutes, now) {
    now = now == null ? Date.now() : now;
    return Object.assign({}, reminder, { dueAt: now + minutes * MINUTE, notifiedAt: null, done: false });
  }

  function isDue(reminder, now) {
    return !reminder.done && reminder.dueAt <= now;
  }

  /** Due reminders the user hasn't been alerted about yet. */
  function dueToNotify(list, now) {
    return list.filter(function (r) { return isDue(r, now) && !r.notifiedAt; });
  }

  function groupReminders(list, now) {
    const byDue = function (a, b) { return a.dueAt - b.dueAt; };
    return {
      due: list.filter(function (r) { return isDue(r, now); }).sort(byDue),
      upcoming: list.filter(function (r) { return !r.done && r.dueAt > now; }).sort(byDue),
      done: list.filter(function (r) { return r.done; }).sort(function (a, b) { return (b.completedAt || 0) - (a.completedAt || 0); }),
    };
  }

  function plural(n, word) {
    return n + ' ' + word + (n === 1 ? '' : 's');
  }

  /** Human-friendly distance between `target` and `now`, e.g. "in 5 min", "2 h ago". */
  function formatRelative(target, now) {
    const diff = target - now;
    const abs = Math.abs(diff);
    if (abs < 30 * 1000) return diff >= 0 ? 'in a moment' : 'just now';
    let text;
    if (abs < HOUR) text = Math.max(1, Math.round(abs / MINUTE)) + ' min';
    else if (abs < DAY) {
      const h = Math.floor(abs / HOUR);
      const m = Math.round((abs - h * HOUR) / MINUTE);
      text = h + ' h' + (m && h < 6 ? ' ' + m + ' min' : '');
    } else text = plural(Math.round(abs / DAY), 'day');
    return diff >= 0 ? 'in ' + text : text + ' ago';
  }

  function pad(n) { return String(n).padStart(2, '0'); }

  /** Value for <input type="datetime-local"> in the user's local time zone. */
  function toLocalInputValue(ms) {
    const d = new Date(ms);
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
      'T' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  /** Parse a datetime-local value as local time (Date.parse is inconsistent across browsers). */
  function fromLocalInputValue(value) {
    const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(String(value || ''));
    if (!m) return NaN;
    return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], 0, 0).getTime();
  }

  function atLocalTime(ms, hours, minutes) {
    const d = new Date(ms);
    d.setHours(hours, minutes, 0, 0);
    return d.getTime();
  }

  const PRESETS = [
    { id: '5m', label: '5 min' },
    { id: '15m', label: '15 min' },
    { id: '1h', label: '1 hour' },
    { id: 'tonight', label: 'Tonight 8 pm' },
    { id: 'tomorrow', label: 'Tomorrow 9 am' },
  ];

  function presetTime(id, now) {
    now = now == null ? Date.now() : now;
    switch (id) {
      case '5m': return now + 5 * MINUTE;
      case '15m': return now + 15 * MINUTE;
      case '1h': return now + HOUR;
      case 'tonight': {
        const t = atLocalTime(now, 20, 0);
        return t > now ? t : addDaysLocal(t, 1);
      }
      case 'tomorrow': return atLocalTime(addDaysLocal(now, 1), 9, 0);
      default: throw new Error('Unknown preset: ' + id);
    }
  }

  function isValidStored(r) {
    return r && typeof r === 'object' &&
      typeof r.id === 'string' && r.id &&
      typeof r.text === 'string' && r.text.trim() &&
      Number.isFinite(r.dueAt) &&
      REPEATS.includes(r.repeat);
  }

  /** Safely parse saved data. Bad or corrupted entries are skipped instead of crashing the app. */
  function parseStored(raw) {
    if (!raw) return [];
    let data;
    try { data = JSON.parse(raw); } catch (e) { return []; }
    const list = Array.isArray(data) ? data : (data && Array.isArray(data.reminders) ? data.reminders : []);
    const seen = new Set();
    return list.filter(isValidStored).filter(function (r) {
      if (seen.has(r.id)) return false;
      seen.add(r.id);
      return true;
    }).map(function (r) {
      return {
        id: r.id,
        text: r.text.slice(0, MAX_TEXT),
        dueAt: r.dueAt,
        repeat: r.repeat,
        done: !!r.done,
        notifiedAt: Number.isFinite(r.notifiedAt) ? r.notifiedAt : null,
        completedAt: Number.isFinite(r.completedAt) ? r.completedAt : null,
        createdAt: Number.isFinite(r.createdAt) ? r.createdAt : r.dueAt,
      };
    });
  }

  /** Stable positive 31-bit number for a reminder id (native notifications need integer ids). */
  function hashId(id) {
    let h = 0;
    for (let i = 0; i < id.length; i++) h = (Math.imul(h, 31) + id.charCodeAt(i)) | 0;
    return Math.abs(h) % 200000000;
  }

  /**
   * Which OS notifications to schedule so reminders fire even when the app is closed.
   * One-off reminders get one; repeating reminders get their next `perRepeat` times,
   * so they keep firing for a while even if the app is never opened.
   */
  function plannedNotifications(list, now, perRepeat) {
    perRepeat = perRepeat || 8;
    const out = [];
    list.forEach(function (r) {
      if (r.done) return;
      let at = r.dueAt;
      for (let k = 0; k < (r.repeat === 'none' ? 1 : perRepeat); k++) {
        if (k > 0) at = nextOccurrence(at, r.repeat, at);
        if (at > now) out.push({ id: hashId(r.id) * 10 + k, reminderId: r.id, text: r.text, at: at });
      }
    });
    return out;
  }

  function serialize(list) {
    return JSON.stringify({ version: 1, reminders: list });
  }

  return {
    MINUTE: MINUTE, HOUR: HOUR, DAY: DAY, MAX_TEXT: MAX_TEXT,
    REPEATS: REPEATS, REPEAT_LABELS: REPEAT_LABELS, PRESETS: PRESETS,
    createReminder: createReminder, updateReminder: updateReminder,
    nextOccurrence: nextOccurrence, complete: complete, reopen: reopen, snooze: snooze,
    isDue: isDue, dueToNotify: dueToNotify, groupReminders: groupReminders,
    formatRelative: formatRelative, toLocalInputValue: toLocalInputValue,
    fromLocalInputValue: fromLocalInputValue, presetTime: presetTime,
    parseStored: parseStored, serialize: serialize,
    hashId: hashId, plannedNotifications: plannedNotifications,
  };
});
