/* Tiny Reminder — UI layer. All date/time rules live in reminders.js. */
(function () {
  'use strict';

  const T = window.TinyReminder;
  const STORAGE_KEY = 'tiny-reminder:v1';
  const TICK_MS = 1000;

  const $ = (id) => document.getElementById(id);
  const els = {
    form: $('reminder-form'), text: $('text'), due: $('due'), repeat: $('repeat'),
    presets: $('presets'), error: $('form-error'), submit: $('submit-btn'), cancel: $('cancel-edit'),
    dueSection: $('due-section'), dueList: $('due-list'),
    upcomingList: $('upcoming-list'), upcomingCount: $('upcoming-count'), empty: $('empty'),
    doneSection: $('done-section'), doneList: $('done-list'), doneCount: $('done-count'), clearDone: $('clear-done'),
    banner: $('notify-banner'), bannerBtn: $('notify-btn'),
    toast: $('toast'), template: $('item-template'),
  };

  // Running inside the Android app (Capacitor)? Then use real OS notifications,
  // which fire even when the app is closed or the phone restarts.
  const Cap = window.Capacitor;
  const isNative = !!(Cap && Cap.isNativePlatform && Cap.isNativePlatform());
  const Native = isNative ? ((Cap.Plugins && Cap.Plugins.LocalNotifications) || Cap.registerPlugin('LocalNotifications')) : null;
  const CHANNEL_ID = 'reminders';
  let nativeSyncTimer = null;

  let reminders = [];
  let editingId = null;
  let dueTouched = false; // has the user picked a time themselves?
  let lastLayoutKey = '';
  let toastTimer = null;
  let audioCtx = null;

  const dateFmt = new Intl.DateTimeFormat(undefined, {
    weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  });

  // ---------- storage ----------
  function load() {
    try { reminders = T.parseStored(localStorage.getItem(STORAGE_KEY)); }
    catch (e) { reminders = []; }
  }

  function save() {
    try { localStorage.setItem(STORAGE_KEY, T.serialize(reminders)); }
    catch (e) { showToast('Could not save. Your browser storage may be full or disabled.'); }
  }

  function replace(updated) {
    reminders = reminders.map((r) => (r.id === updated.id ? updated : r));
  }

  function commit() {
    save();
    render();
    scheduleNativeSync();
  }

  // ---------- native (Android) notifications ----------
  function scheduleNativeSync() {
    if (!Native) return;
    clearTimeout(nativeSyncTimer);
    nativeSyncTimer = setTimeout(syncNative, 150);
  }

  /** Replace every pending OS notification with the current plan. */
  async function syncNative() {
    if (!Native) return;
    try {
      const pending = await Native.getPending();
      if (pending.notifications.length) {
        await Native.cancel({ notifications: pending.notifications.map((n) => ({ id: n.id })) });
      }
      const plan = T.plannedNotifications(reminders, Date.now()).slice(0, 400); // Android caps alarms per app
      if (!plan.length) return;
      await Native.schedule({
        notifications: plan.map((p) => ({
          id: p.id,
          title: '⏰ ' + p.text,
          body: 'Reminder · ' + dateFmt.format(p.at),
          channelId: CHANNEL_ID,
          schedule: { at: new Date(p.at), allowWhileIdle: true },
          extra: { reminderId: p.reminderId },
        })),
      });
    } catch (e) {
      console.warn('Could not schedule notifications', e);
    }
  }

  async function initNative() {
    if (!Native) return;
    try {
      await Native.createChannel({
        id: CHANNEL_ID, name: 'Reminders', description: 'Your Tiny Reminder alerts',
        importance: 5, visibility: 1, vibration: true,
      });
    } catch (e) { /* channel already exists or not supported */ }
    // Tapping a notification opens the app; show what's due right away.
    try { Native.addListener('localNotificationActionPerformed', () => tick()); } catch (e) { /* optional */ }
    document.querySelector('.footer p').textContent =
      'Saved on this phone. Reminders arrive as notifications, even when the app is closed.';
    await updateNativeBanner();
    syncNative();
  }

  /** Banner for missing permissions: notifications first, then on-time ("exact") alarms. */
  async function updateNativeBanner() {
    try {
      const perm = await Native.checkPermissions();
      if (perm.display !== 'granted') {
        setBanner('Allow notifications so your reminders can reach you.', 'Allow', async () => {
          await Native.requestPermissions();
          await updateNativeBanner();
          syncNative();
        });
        return;
      }
      if (Native.checkExactNotificationSetting) {
        const exact = await Native.checkExactNotificationSetting();
        if (exact && exact.exact_alarm && exact.exact_alarm !== 'granted') {
          setBanner('For on-time reminders, allow "Alarms & reminders" for Tiny Reminder.', 'Open settings', async () => {
            await Native.changeExactNotificationSetting();
            await updateNativeBanner();
            syncNative();
          });
          return;
        }
      }
      els.banner.hidden = true;
    } catch (e) {
      els.banner.hidden = true;
    }
  }

  let bannerAction = null;
  function setBanner(text, buttonLabel, action) {
    $('notify-text').textContent = text;
    els.bannerBtn.textContent = buttonLabel;
    bannerAction = action;
    els.banner.hidden = false;
  }

  // ---------- alerts ----------
  function unlockAudio() {
    if (audioCtx) return;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (Ctx) { try { audioCtx = new Ctx(); } catch (e) { audioCtx = null; } }
  }

  function beep() {
    if (!audioCtx) return;
    try {
      if (audioCtx.state === 'suspended') audioCtx.resume();
      const t0 = audioCtx.currentTime;
      [0, 0.25, 0.5].forEach((offset, i) => {
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = 'sine';
        osc.frequency.value = i === 2 ? 1046 : 880;
        gain.gain.setValueAtTime(0.0001, t0 + offset);
        gain.gain.exponentialRampToValueAtTime(0.25, t0 + offset + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, t0 + offset + 0.2);
        osc.connect(gain).connect(audioCtx.destination);
        osc.start(t0 + offset);
        osc.stop(t0 + offset + 0.22);
      });
    } catch (e) { /* sound is a nice-to-have */ }
  }

  function canNotify() {
    return 'Notification' in window && Notification.permission === 'granted';
  }

  function systemNotify(r) {
    if (isNative || !canNotify()) return;
    try {
      const n = new Notification('⏰ ' + r.text, {
        body: 'Reminder · ' + dateFmt.format(r.dueAt),
        tag: r.id, // the browser shows one notification per reminder, even with several tabs open
        requireInteraction: true,
      });
      n.onclick = () => { window.focus(); n.close(); };
    } catch (e) { /* e.g. mobile Chrome needs a service worker; the in-page alert still works */ }
  }

  function alertFor(list) {
    list.forEach(systemNotify);
    beep();
    showToast(list.length === 1 ? '⏰ ' + list[0].text : '⏰ ' + list.length + ' reminders are due');
  }

  function updateBanner() {
    if (isNative) { updateNativeBanner(); return; }
    const supported = 'Notification' in window && window.isSecureContext;
    els.banner.hidden = !(supported && Notification.permission === 'default');
  }

  function requestNotifications() {
    if (isNative) {
      Native.checkPermissions().then((p) => {
        if (p.display === 'prompt' || p.display === 'prompt-with-rationale') {
          return Native.requestPermissions().then(updateNativeBanner).then(syncNative);
        }
      }).catch(() => {});
      return;
    }
    if (!('Notification' in window) || Notification.permission !== 'default') return;
    try {
      const p = Notification.requestPermission(updateBanner);
      if (p && p.then) p.then(updateBanner, updateBanner);
    } catch (e) { updateBanner(); }
  }

  // ---------- toast ----------
  function showToast(message, action) {
    clearTimeout(toastTimer);
    els.toast.textContent = message;
    if (action) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-small btn-ghost';
      btn.style.marginLeft = '12px';
      btn.style.color = 'inherit';
      btn.textContent = action.label;
      btn.addEventListener('click', () => { els.toast.hidden = true; action.run(); });
      els.toast.appendChild(btn);
    }
    els.toast.hidden = false;
    toastTimer = setTimeout(() => { els.toast.hidden = true; }, action ? 7000 : 4000);
  }

  // ---------- form ----------
  function setDefaultDue() {
    els.due.value = T.toLocalInputValue(T.presetTime('15m'));
    dueTouched = false;
  }

  /** If the page sits open for a while, keep the untouched default time from drifting into the past. */
  function keepDefaultFresh(now) {
    if (editingId || dueTouched) return;
    const current = T.fromLocalInputValue(els.due.value);
    if (!(current > now + 5 * T.MINUTE)) setDefaultDue();
  }

  function showError(msg) {
    els.error.textContent = msg;
    els.error.hidden = !msg;
  }

  function resetForm() {
    editingId = null;
    els.form.reset();
    els.repeat.value = 'none';
    setDefaultDue();
    els.submit.textContent = 'Add reminder';
    els.cancel.hidden = true;
    showError('');
  }

  function startEdit(id) {
    const r = reminders.find((x) => x.id === id);
    if (!r) return;
    editingId = id;
    els.text.value = r.text;
    els.due.value = T.toLocalInputValue(r.dueAt);
    els.repeat.value = r.repeat;
    els.submit.textContent = 'Save changes';
    els.cancel.hidden = false;
    showError('');
    els.form.scrollIntoView({ behavior: 'smooth', block: 'start' });
    els.text.focus();
  }

  function onSubmit(e) {
    e.preventDefault();
    const input = {
      text: els.text.value,
      dueAt: T.fromLocalInputValue(els.due.value),
      repeat: els.repeat.value,
    };
    try {
      let saved;
      if (editingId) {
        const existing = reminders.find((r) => r.id === editingId);
        if (!existing) throw new Error('That reminder no longer exists.');
        saved = T.updateReminder(existing, input);
        replace(saved);
      } else {
        saved = T.createReminder(input);
        reminders.push(saved);
      }
      const wasEditing = !!editingId;
      resetForm();
      commit();
      showToast((wasEditing ? 'Updated · ' : 'Reminder set · ') + dateFmt.format(saved.dueAt) +
        ' (' + T.formatRelative(saved.dueAt, Date.now()) + ')');
      requestNotifications(); // asks only once, and only after a click, as browsers require
      els.text.focus();
    } catch (err) {
      showError(err.message);
      (/time|date|passed/i.test(err.message) ? els.due : els.text).focus();
    }
  }

  // ---------- actions ----------
  function act(id, kind, arg) {
    const r = reminders.find((x) => x.id === id);
    if (!r) return;
    const now = Date.now();
    switch (kind) {
      case 'done': {
        const next = T.complete(r, now);
        replace(next);
        commit();
        if (r.repeat !== 'none') showToast('Next one · ' + dateFmt.format(next.dueAt));
        break;
      }
      case 'snooze':
        replace(T.snooze(r, arg, now));
        commit();
        showToast('Snoozed for ' + arg + ' min');
        break;
      case 'reopen':
        replace(T.reopen(r, now));
        commit();
        break;
      case 'edit':
        startEdit(id);
        break;
      case 'delete': {
        const index = reminders.indexOf(r);
        reminders = reminders.filter((x) => x.id !== id);
        if (editingId === id) resetForm();
        commit();
        showToast('Reminder deleted', {
          label: 'Undo',
          run: () => {
            reminders.splice(Math.min(index, reminders.length), 0, r);
            commit();
          },
        });
        break;
      }
    }
  }

  function button(label, kind, arg, extraClass, ariaLabel) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn btn-small ' + (extraClass || 'btn-ghost');
    b.textContent = label;
    b.dataset.action = kind;
    if (arg != null) b.dataset.arg = String(arg);
    if (ariaLabel) b.setAttribute('aria-label', ariaLabel);
    return b;
  }

  // ---------- render ----------
  function buildItem(r, kind, now) {
    const li = els.template.content.firstElementChild.cloneNode(true);
    li.dataset.id = r.id;
    li.classList.toggle('is-due', kind === 'due');
    li.classList.toggle('is-done', kind === 'done');
    li.querySelector('.item-text').textContent = r.text;
    const when = li.querySelector('.item-when');
    when.dateTime = new Date(r.dueAt).toISOString();
    when.textContent = dateFmt.format(kind === 'done' && r.completedAt ? r.completedAt : r.dueAt);
    li.querySelector('.item-rel').textContent = kind === 'done'
      ? 'done ' + T.formatRelative(r.completedAt || now, now)
      : T.formatRelative(r.dueAt, now);
    li.querySelector('.item-repeat').textContent = r.repeat !== 'none' ? ' · 🔁 ' + T.REPEAT_LABELS[r.repeat] : '';

    const actions = li.querySelector('.item-actions');
    const name = ' "' + r.text + '"';
    if (kind === 'due') {
      actions.append(
        button(r.repeat === 'none' ? 'Done' : 'Done · next', 'done', null, 'btn-primary', 'Mark done' + name),
        button('+5 min', 'snooze', 5, null, 'Snooze 5 minutes' + name),
        button('+15 min', 'snooze', 15, null, 'Snooze 15 minutes' + name),
        button('Delete', 'delete', null, 'btn-ghost btn-danger', 'Delete' + name),
      );
    } else if (kind === 'upcoming') {
      actions.append(
        button('Done', 'done', null, null, 'Mark done' + name),
        button('Edit', 'edit', null, null, 'Edit' + name),
        button('Delete', 'delete', null, 'btn-ghost btn-danger', 'Delete' + name),
      );
    } else {
      actions.append(
        button('Undo', 'reopen', null, null, 'Mark not done' + name),
        button('Delete', 'delete', null, 'btn-ghost btn-danger', 'Delete' + name),
      );
    }
    return li;
  }

  function fill(list, items, kind, now) {
    const frag = document.createDocumentFragment();
    items.forEach((r) => frag.appendChild(buildItem(r, kind, now)));
    list.replaceChildren(frag);
  }

  function layoutKey(groups) {
    return ['due', 'upcoming', 'done'].map((k) => groups[k].map((r) => r.id).join(',')).join('|');
  }

  function render() {
    const now = Date.now();
    const g = T.groupReminders(reminders, now);
    fill(els.dueList, g.due, 'due', now);
    fill(els.upcomingList, g.upcoming, 'upcoming', now);
    fill(els.doneList, g.done, 'done', now);
    els.dueSection.hidden = g.due.length === 0;
    els.doneSection.hidden = g.done.length === 0;
    els.upcomingCount.textContent = g.upcoming.length ? '(' + g.upcoming.length + ')' : '';
    els.doneCount.textContent = g.done.length ? '(' + g.done.length + ')' : '';
    els.empty.hidden = g.upcoming.length > 0;
    els.empty.textContent = reminders.length === 0 ? 'No reminders yet. Add one above. ✨' : 'Nothing else coming up. 🎉';
    document.title = (g.due.length ? '(' + g.due.length + ') ⏰ ' : '') + 'Tiny Reminder';
    lastLayoutKey = layoutKey(g);
  }

  /** Cheap per-second update: only refresh the "in 5 min" labels, without rebuilding the list. */
  function refreshLabels(now) {
    document.querySelectorAll('.item').forEach((li) => {
      const r = reminders.find((x) => x.id === li.dataset.id);
      if (!r) return;
      li.querySelector('.item-rel').textContent = r.done
        ? 'done ' + T.formatRelative(r.completedAt || now, now)
        : T.formatRelative(r.dueAt, now);
    });
  }

  function tick() {
    const now = Date.now();
    const fresh = T.dueToNotify(reminders, now);
    if (fresh.length) {
      fresh.forEach((r) => replace(Object.assign({}, r, { notifiedAt: now })));
      save();
      alertFor(fresh);
    }
    keepDefaultFresh(now);
    if (layoutKey(T.groupReminders(reminders, now)) !== lastLayoutKey) render();
    else refreshLabels(now);
  }

  // ---------- init ----------
  function init() {
    T.REPEATS.forEach((value) => {
      const opt = document.createElement('option');
      opt.value = value;
      opt.textContent = T.REPEAT_LABELS[value];
      els.repeat.appendChild(opt);
    });

    T.PRESETS.forEach((p) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'chip';
      chip.textContent = p.label;
      chip.addEventListener('click', () => {
        els.due.value = T.toLocalInputValue(T.presetTime(p.id));
        dueTouched = true;
        showError('');
        if (!els.text.value.trim()) els.text.focus();
      });
      els.presets.appendChild(chip);
    });

    els.form.addEventListener('submit', onSubmit);
    els.cancel.addEventListener('click', resetForm);
    els.form.addEventListener('keydown', (e) => { if (e.key === 'Escape' && editingId) resetForm(); });
    els.text.addEventListener('input', () => showError(''));
    els.due.addEventListener('input', () => { dueTouched = true; showError(''); });

    // One click handler for every reminder button (event delegation).
    document.querySelector('.app').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-action]');
      const li = btn && btn.closest('.item');
      if (!li) return;
      act(li.dataset.id, btn.dataset.action, btn.dataset.arg ? Number(btn.dataset.arg) : undefined);
    });

    els.clearDone.addEventListener('click', () => {
      const removed = reminders.filter((r) => r.done);
      reminders = reminders.filter((r) => !r.done);
      commit();
      showToast('Cleared ' + removed.length + ' done', {
        label: 'Undo',
        run: () => { reminders = reminders.concat(removed); commit(); },
      });
    });

    els.bannerBtn.addEventListener('click', () => (bannerAction ? bannerAction() : requestNotifications()));

    // Browsers only allow sound after the user has interacted with the page.
    ['pointerdown', 'keydown'].forEach((ev) => document.addEventListener(ev, unlockAudio, { once: true, capture: true }));

    // Keep several open tabs in sync.
    window.addEventListener('storage', (e) => {
      if (e.key !== STORAGE_KEY) return;
      load();
      if (editingId && !reminders.some((r) => r.id === editingId)) resetForm();
      render();
    });

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) return;
      tick();
      if (isNative) updateNativeBanner(); // user may have changed permissions in Settings
    });

    load();
    resetForm();
    render();
    updateBanner();
    tick();
    setInterval(tick, TICK_MS);
    initNative();
  }

  init();
})();
