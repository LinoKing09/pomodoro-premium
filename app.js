(() => {
  'use strict';

  /* ---------- Config ---------- */
  const PRESETS = [
    { id: 'classic', name: 'Classic', focus: 25, break: 5, long: 15 },
    { id: 'deep', name: 'Deep Work', focus: 50, break: 10, long: 30 },
    { id: 'flow', name: 'Flow State', focus: 90, break: 20, long: 40 },
  ];
  const THEMES = ['midnight', 'pomodoro'];
  const THEME_COLOR = { midnight: '#08142b', pomodoro: '#a8261e' };
  // ?speed=60 turns minutes into seconds (handy for trying things out).
  const SPEED = Math.max(1, Number(new URLSearchParams(location.search).get('speed')) || 1);

  const DEFAULTS = {
    theme: 'midnight',
    mode: 'classic',
    autoBreak: true,
    autoFocus: false,
    sound: true,
    notify: false,
    wake: true,
    autoHide: true,
    intent: '',
    autoStartPlan: true,
    collapsePanels: false,
    hidePlayer: false,
    panel: '',
    clientId: '',
    music: true,
    pauseMusic: true,
    fade: true,
    longBreak: true,
    longEvery: 4,
    customModes: [], // [{ id, name, focus, break, long }] — modes the user made
    deviceId: '',
    playlists: { focus: null, break: null },
    order: { focus: 'shuffle', break: 'continuous' },
    coverTint: false,
    npStyle: 'simple',
    npQueueOpen: false,
    phaseVolume: { on: false, focus: 70, break: 35 },
    sessionMusic: false,
    ambient: 'off',
    ambientVolume: 40,
    ambientBreaks: false,
    bgAnims: [], // background animations, up to three
    bgAnimStrength: 60,
  };

  /* ---------- Storage ---------- */
  const store = {
    get(key, fallback) {
      try { const v = JSON.parse(localStorage.getItem(key)); return v ?? fallback; } catch { return fallback; }
    },
    set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch {} },
  };

  const settings = { ...DEFAULTS, ...store.get('pomo.settings', {}) };
  settings.playlists = { ...DEFAULTS.playlists, ...settings.playlists };
  settings.order = { ...DEFAULTS.order, ...settings.order };
  settings.phaseVolume = { ...DEFAULTS.phaseVolume, ...settings.phaseVolume };
  const saveSettings = () => store.set('pomo.settings', settings);
  if (!Array.isArray(settings.customModes)) settings.customModes = [];

  let timer = { phase: 'focus', running: false, endAt: 0, remaining: null, long: false, count: 0, itemId: null, ...store.get('pomo.timer', {}) };
  const saveTimer = () => store.set('pomo.timer', timer);

  const positions = store.get('pomo.positions', {}); // playlistId -> { trackUri, progressMs }
  const savePositions = () => store.set('pomo.positions', positions);

  /* Plan ("schedule"): sessions run in order, each one = focus + break. The first item is the current one. */
  // [{ id, preset, topic, at? }] — `at`: planned start time (timestamp); without it a session follows the one before.
  const plan = store.get('pomo.plan', []);
  const savePlan = () => store.set('pomo.plan', plan);
  {
    // Older versions kept one start time for the whole plan.
    const old = store.get('pomo.planStart', null);
    if (old && plan[0] && !plan[0].at) { plan[0].at = old; savePlan(); }
    try { localStorage.removeItem('pomo.planStart'); } catch {}
  }
  if (settings.custom) {
    // Older versions had one "Custom" mode with minutes set in the settings: keep it as a mode of its own if it was used.
    const c = { focus: 30, break: 5, long: 15, ...settings.custom };
    const used = settings.mode === 'custom' || plan.some(i => i.preset === 'custom') ||
      store.get('pomo.templates', []).some(t => t.items?.some(i => i.preset === 'custom')) ||
      c.focus !== 30 || c.break !== 5 || c.long !== 15;
    if (used && !settings.customModes.some(m => m.id === 'custom')) settings.customModes.push({ id: 'custom', name: 'Custom', focus: c.focus, break: c.break, long: c.long });
    delete settings.custom;
    saveSettings();
  }
  const newId = () => Math.random().toString(36).slice(2, 10);

  /* History: focus sessions and minutes per day (YYYY-MM-DD). */
  const dayKey = (d = new Date()) => d.toLocaleDateString('en-CA');
  const today = () => dayKey();
  const history = store.get('pomo.history', {});
  {
    // Carry over the counter from the version that only knew "today".
    const old = store.get('pomo.stats', null);
    if (old?.date && old.sessions && !history[old.date]) {
      history[old.date] = { sessions: old.sessions, minutes: old.minutes };
      store.set('pomo.history', history);
    }
  }
  function logSession(minutes) {
    const d = history[today()] || (history[today()] = { sessions: 0, minutes: 0 });
    d.sessions += 1;
    d.minutes += minutes;
    store.set('pomo.history', history);
    weekStats.render();
  }

  /* ---------- DOM ---------- */
  const $ = id => document.getElementById(id);

  /* ---------- Own dropdowns and dialogs (instead of the browser's) ---------- */
  const ui = (() => {
    const CHEVRON = '<svg class="chev" viewBox="0 0 24 24"><path d="M7 10l5 5 5-5"/></svg>';
    const CHECK = '<svg class="tick" viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
    const valueProp = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
    const indexProp = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'selectedIndex');
    let menu = null, openFor = null, active = -1;

    function closeMenu(focusButton = false) {
      if (!menu) return;
      menu.remove();
      menu = null;
      const btn = openFor?._button;
      btn?.setAttribute('aria-expanded', 'false');
      btn?.classList.remove('open');
      if (focusButton) btn?.focus();
      openFor = null;
    }

    function highlight(i) {
      const items = [...menu.querySelectorAll('.cmenu-item')];
      if (!items.length) return;
      active = (i + items.length) % items.length;
      items.forEach((it, n) => it.classList.toggle('active', n === active));
      // Scroll inside the menu only (scrollIntoView could scroll the page and close the menu).
      const it = items[active];
      if (it.offsetTop < menu.scrollTop) menu.scrollTop = it.offsetTop;
      else if (it.offsetTop + it.offsetHeight > menu.scrollTop + menu.clientHeight) menu.scrollTop = it.offsetTop + it.offsetHeight - menu.clientHeight;
    }

    function choose(select, value) {
      closeMenu(true);
      if (select.value === value) return;
      select.value = value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    }

    function openMenu(select) {
      if (openFor === select) return closeMenu();
      closeMenu();
      const btn = select._button;
      menu = document.createElement('div');
      menu.className = 'cmenu';
      menu.setAttribute('role', 'listbox');
      [...select.options].forEach((opt, i) => {
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'cmenu-item';
        item.setAttribute('role', 'option');
        item.setAttribute('aria-selected', String(opt.selected));
        item.innerHTML = `<span></span>${CHECK}`;
        item.firstChild.textContent = opt.textContent;
        item.disabled = opt.disabled;
        item.addEventListener('click', () => choose(select, opt.value));
        item.addEventListener('pointermove', () => highlight(i));
        menu.append(item);
      });
      document.body.append(menu);
      openFor = select;
      place();
      btn.setAttribute('aria-expanded', 'true');
      btn.classList.add('open');
      highlight(Math.max(0, select.selectedIndex));
    }

    /** Below the button, or above it when there is no room; never wider than the screen. */
    function place() {
      const r = openFor._button.getBoundingClientRect();
      if (r.bottom < 0 || r.top > innerHeight || !r.width) return closeMenu(); // the button scrolled away
      menu.style.minWidth = `${Math.min(r.width, innerWidth - 16)}px`;
      const h = Math.min(menu.scrollHeight, 320);
      const below = innerHeight - r.bottom - 8;
      const top = below >= h || below >= r.top ? r.bottom + 6 : Math.max(8, r.top - h - 6);
      menu.style.top = `${top}px`;
      const left = r.left + r.width / 2 > innerWidth / 2 ? r.right - menu.offsetWidth : r.left; // right-hand buttons: align right edges
      menu.style.left = `${Math.max(8, Math.min(left, innerWidth - menu.offsetWidth - 8))}px`;
      menu.style.maxHeight = `${Math.max(120, top > r.top ? below - 6 : r.top - 14)}px`;
    }

    /** Puts an app-styled button + menu in front of a <select>; the select stays the source of truth. */
    function enhance(select) {
      if (select._button) return select;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `cselect ${select.className}`;
      btn.setAttribute('aria-haspopup', 'listbox');
      btn.setAttribute('aria-expanded', 'false');
      if (select.getAttribute('aria-label')) btn.setAttribute('aria-label', select.getAttribute('aria-label'));
      btn.innerHTML = `<span class="cselect-label"></span>${CHEVRON}`;
      select._button = btn;
      select.classList.add('native-hidden');
      select.tabIndex = -1;
      select.after(btn);
      const sync = () => {
        const opt = select.options[select.selectedIndex];
        btn.querySelector('.cselect-label').textContent = opt ? opt.textContent : '';
        btn.disabled = select.disabled;
      };
      select._sync = sync;
      // Keep the button up to date when code changes the value or the options.
      Object.defineProperty(select, 'value', {
        configurable: true,
        get() { return valueProp.get.call(this); },
        set(v) { valueProp.set.call(this, v); sync(); },
      });
      Object.defineProperty(select, 'selectedIndex', {
        configurable: true,
        get() { return indexProp.get.call(this); },
        set(v) { indexProp.set.call(this, v); sync(); },
      });
      new MutationObserver(sync).observe(select, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] });
      select.addEventListener('change', sync);
      btn.addEventListener('click', () => openMenu(select));
      btn.addEventListener('keydown', e => {
        if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) {
          e.preventDefault();
          e.stopPropagation();
          if (openFor !== select) openMenu(select);
          else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') highlight(active + (e.key === 'ArrowDown' ? 1 : -1));
          else menu.querySelectorAll('.cmenu-item')[active]?.click();
        } else if (e.key === 'Escape' && openFor === select) {
          e.preventDefault();
          e.stopPropagation();
          closeMenu(true);
        } else if (e.key === 'Tab') closeMenu();
      });
      sync();
      return select;
    }

    document.addEventListener('pointerdown', e => {
      if (menu && !menu.contains(e.target) && !openFor?._button.contains(e.target)) closeMenu();
    }, true);
    document.addEventListener('scroll', e => { if (menu && !menu.contains(e.target)) place(); }, true);
    addEventListener('resize', () => closeMenu());

    /* Dialogs: confirm and "enter a name" */
    function dialog({ title, text = '', input = null, ok = 'OK', cancel = 'Cancel', danger = false }) {
      closeMenu();
      return new Promise(resolve => {
        const back = document.createElement('div');
        back.className = 'dialog-back';
        back.innerHTML = `<div class="dialog" role="dialog" aria-modal="true">
          <h3></h3><p></p>
          ${input ? '<input type="text" class="dialog-input" maxlength="60" spellcheck="false" autocomplete="off">' : ''}
          <div class="dialog-actions"><button type="button" class="btn dialog-cancel"></button><button type="button" class="btn dialog-ok"></button></div>
        </div>`;
        back.querySelector('h3').textContent = title;
        const p = back.querySelector('p');
        p.textContent = text;
        p.hidden = !text;
        const field = back.querySelector('.dialog-input');
        if (field) { field.value = input.value || ''; field.placeholder = input.placeholder || ''; }
        const okBtn = back.querySelector('.dialog-ok');
        okBtn.textContent = ok;
        okBtn.classList.toggle('danger', danger);
        back.querySelector('.dialog-cancel').textContent = cancel;
        const previous = document.activeElement;
        const done = result => {
          back.remove();
          previous?.focus?.();
          resolve(result);
        };
        const accept = () => {
          if (!field) return done(true);
          const v = field.value.trim();
          if (!v) { field.focus(); field.classList.add('shake'); setTimeout(() => field.classList.remove('shake'), 400); return; }
          done(v);
        };
        okBtn.onclick = accept;
        back.querySelector('.dialog-cancel').onclick = () => done(field ? null : false);
        back.addEventListener('pointerdown', e => { if (e.target === back) done(field ? null : false); });
        back.addEventListener('keydown', e => {
          e.stopPropagation();
          if (e.key === 'Escape') { e.preventDefault(); done(field ? null : false); }
          else if (e.key === 'Enter' && (e.target === field || !field)) { e.preventDefault(); accept(); }
          else if (e.key === 'Tab') { // keep the focus inside the dialog
            const f = [...back.querySelectorAll('input, button')];
            const i = f.indexOf(document.activeElement);
            e.preventDefault();
            f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus();
          }
        });
        document.body.append(back);
        (field || okBtn).focus();
        if (field) field.select();
      });
    }

    /** A menu of choices under any button (no <select> behind it). */
    function pick(btn, options, onChoose) {
      if (openFor?._button === btn) return closeMenu();
      const select = document.createElement('select');
      for (const o of options) {
        const opt = new Option(o.label, o.value, false, !!o.selected);
        opt.disabled = !!o.disabled;
        select.append(opt);
      }
      if (!options.some(o => o.selected)) select.selectedIndex = -1;
      select._button = btn;
      select.addEventListener('change', () => onChoose(select.value));
      if (!btn._pickKeys) {
        btn._pickKeys = true;
        btn.addEventListener('keydown', e => {
          if (!menu || openFor?._button !== btn) return;
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); highlight(active + (e.key === 'ArrowDown' ? 1 : -1)); }
          else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); menu.querySelectorAll('.cmenu-item')[active]?.click(); }
          else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMenu(true); }
          else if (e.key === 'Tab') closeMenu();
        });
      }
      openMenu(select);
      // Start on the first choice that can be picked.
      const items = [...menu.querySelectorAll('.cmenu-item')];
      const first = Math.max(0, select.selectedIndex >= 0 ? select.selectedIndex : items.findIndex(i => !i.disabled));
      highlight(first);
    }

    return {
      enhance,
      pick,
      closeMenu,
      confirm: (title, opts = {}) => dialog({ title, ok: 'OK', ...opts }),
      prompt: (title, opts = {}) => dialog({ title, input: { value: opts.value, placeholder: opts.placeholder }, ok: 'Save', ...opts }),
    };
  })();
  const el = {
    modes: $('modes'), timer: $('timer'), phase: $('phaseLabel'), fill: $('progressFill'),
    start: $('startBtn'), reset: $('resetBtn'), skip: $('skipBtn'), extend: $('extendBtn'), intent: $('intent'),
    stats: $('stats'), nowPlaying: $('nowPlaying'), toast: $('toast'),
    drawer: $('drawer'), scrim: $('scrim'),
  };

  /* ---------- Timer ---------- */
  const modes = () => [...PRESETS, ...settings.customModes];
  const presetById = id => modes().find(m => m.id === id) || PRESETS[0];
  /** The plan item the timer is in right now (always the first one), or null. */
  const currentItem = () => (timer.itemId && plan[0]?.id === timer.itemId ? plan[0] : null);
  const activeModeId = () => currentItem()?.preset || settings.mode;
  const mode = () => presetById(activeModeId());
  const phaseKey = () => timer.phase === 'focus' ? 'focus' : (timer.long ? 'long' : 'break');
  // `timer.extra`: time added with "+5 min" to the current phase.
  const duration = () => (mode()[phaseKey()] * 60000) / SPEED + (timer.extra || 0);
  const minutesOf = ms => Math.round((ms * SPEED) / 60000);
  const remainingMs = () => timer.running ? Math.max(0, timer.endAt - Date.now()) : (timer.remaining ?? duration());
  const started = () => timer.running || timer.remaining != null;

  /** The plan has not begun: its first session isn't running and none of its breaks is on the clock. */
  const planNotBegun = () => plan.length > 0 && !(currentItem() && (started() || timer.phase === 'break'));
  /** Time left until the planned start while the countdown is shown, otherwise null. */
  function countdownMs() {
    const item = currentItem();
    if (!settings.autoStartPlan || !item?.at || timer.phase !== 'focus' || started()) return null;
    const left = item.at - Date.now();
    return left > 0 ? left : null;
  }
  function setItemStart(item, ts) {
    if (ts) item.at = ts;
    else delete item.at;
    savePlan();
    lastRender = '';
    render();
    schedule.render();
  }
  /** Starts the planned session once its start time is reached (music included). */
  function checkPlannedStart() {
    const item = currentItem();
    if (!item?.at || !settings.autoStartPlan || timer.phase !== 'focus' || started()) return;
    const late = Date.now() - item.at;
    if (late < 0) return;
    if (late > 15 * 60000) { // e.g. the page was closed: don't start a session long after the fact
      setItemStart(item, null);
      toast('The planned start time has passed — press Start when you are ready.', 6000);
      return;
    }
    chime('break');
    notify('Your planned session starts now.');
    start();
  }

  // Drop a stale link to a plan item (e.g. the plan was cleared in another tab).
  if (timer.itemId && !currentItem()) timer.itemId = null;

  /** Countdown format: H:MM:SS from one hour up. */
  function formatLong(ms) {
    const total = Math.ceil(ms / 1000);
    if (total < 3600) return format(ms);
    const h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), s = total % 60;
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  /** "at 15:00", "tomorrow at 09:00", "Friday at 08:30" */
  function startLabel(ts) {
    const d = new Date(ts), now = new Date(), tomorrow = new Date();
    tomorrow.setDate(now.getDate() + 1);
    const day = d.toDateString() === now.toDateString() ? ''
      : d.toDateString() === tomorrow.toDateString() ? 'tomorrow '
      : `${d.toLocaleDateString('en-GB', { weekday: 'long' })} `;
    return `${day}at ${clockTime(ts)}`;
  }

  function format(ms) {
    const total = Math.ceil(ms / 1000);
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  /** `from`: when the phase began (defaults to now). `quiet`: leave Spotify alone (catch-up). */
  function start(from = Date.now(), quiet = false) {
    if (timer.running) return;
    const cur = currentItem();
    if (cur?.at) { delete cur.at; savePlan(); } // the session has begun
    timer.endAt = from + remainingMs();
    timer.remaining = null;
    timer.running = true;
    saveTimer();
    render();
    updateWakeLock();
    if (!quiet) music.onStart(timer.phase);
  }

  function pause() {
    if (!timer.running) return;
    timer.remaining = remainingMs();
    timer.running = false;
    saveTimer();
    render();
    updateWakeLock();
    if (settings.pauseMusic) music.pause();
  }

  function reset() {
    if (countdownMs() != null) return;
    const wasRunning = timer.running;
    timer.running = false;
    timer.remaining = null;
    delete timer.extra;
    saveTimer();
    render();
    updateWakeLock();
    if (wasRunning && settings.pauseMusic) music.pause();
  }

  /** Keeps the time already spent when the current phase gets a new length. */
  function retime(oldDuration) {
    const newDuration = duration();
    if (timer.running) {
      const elapsed = oldDuration - (timer.endAt - Date.now());
      timer.endAt = Date.now() + Math.max(0, newDuration - elapsed);
    } else if (timer.remaining != null) {
      timer.remaining = Math.max(0, newDuration - (oldDuration - timer.remaining));
    }
    saveTimer();
    render();
  }

  /**
   * Moves the timer to the next phase. `completed` = the phase ran out (vs. skipped).
   * A finished break removes its plan item. Returns true when that was the last planned session.
   */
  function step(completed) {
    schedule.retire();
    let count = timer.count || 0;
    const item = currentItem();
    if (timer.phase === 'focus') {
      if (completed) { logSession(minutesOf(duration())); count += 1; }
      if (item && plan.length === 1) {
        // Last planned session: no break after it, the schedule is done.
        plan.shift();
        savePlan();
        timer = { phase: 'focus', running: false, endAt: 0, remaining: null, long: false, count, itemId: null };
        return true;
      }
      const long = settings.longBreak && count >= settings.longEvery;
      timer = { phase: 'break', running: false, endAt: 0, remaining: null, long, count, itemId: item?.id || null };
      return false;
    }
    if (timer.long) count = 0;
    if (item) { plan.shift(); savePlan(); }
    timer = { phase: 'focus', running: false, endAt: 0, remaining: null, long: false, count, itemId: plan[0]?.id || null };
    return !!item && plan.length === 0;
  }

  /** "+5 min": makes the current phase longer (the schedule moves along). */
  function extend(min = 5) {
    if (!started()) return;
    const add = (min * 60000) / SPEED;
    timer.extra = (timer.extra || 0) + add;
    if (timer.running) timer.endAt += add;
    else timer.remaining += add;
    saveTimer();
    render();
    toast(`+${min} min — ${timer.phase === 'focus' ? 'focus' : 'break'} now ends at ${clockTime(Date.now() + remainingMs())}`);
  }

  /** Skip to the next phase by hand. */
  function advance() {
    if (countdownMs() != null) return;
    const wasRunning = timer.running;
    music.leave(timer.phase);
    const planDone = step(false);
    saveTimer();
    if (wasRunning && !planDone && countdownMs() == null) start();
    else { render(); updateWakeLock(); music.pause(); }
    if (planDone) toast('Schedule complete. Nice work!');
  }

  /**
   * Handles every phase that has run out — also several in a row when the page was asleep
   * in the background. Each new phase starts exactly when the previous one ended, so the
   * schedule stays correct; Spotify only gets the final state.
   */
  function completeDue() {
    if (!timer.running || remainingMs() > 0) return;
    const startPhase = timer.phase;
    let finished;
    let planDone = false;
    for (let i = 0; i < 200 && timer.running && remainingMs() <= 0; i++) {
      finished = timer.phase;
      const endedAt = timer.endAt;
      planDone = step(true);
      if (planDone) break;
      const auto = timer.phase === 'break' ? settings.autoBreak : settings.autoFocus;
      const at = timer.phase === 'focus' ? currentItem()?.at : null;
      // A session with its own start time waits for it (the countdown shows meanwhile).
      if (auto && !(at > Date.now())) start(at ? Math.max(endedAt, at) : endedAt, true);
    }
    saveTimer();
    render();
    updateWakeLock();
    // Caught up into the same kind of phase (e.g. focus → break → focus while asleep): the music
    // that is playing is already right, so leave it alone.
    if (!(timer.running && timer.phase === startPhase)) {
      music.leave(startPhase);
      if (timer.running) music.onStart(timer.phase);
      else music.pause();
    }
    chime(finished);
    if (planDone) {
      toast('Schedule complete. Nice work!', 6000);
      notify('Schedule complete — all planned sessions are done.');
    } else {
      notify(finished === 'focus'
        ? (timer.long ? 'Great work — time for a long break.' : 'Focus session done — time for a break.')
        : 'Break is over — back to focus.');
    }
  }

  async function setMode(id) {
    if (id === activeModeId()) return;
    const item = currentItem();
    if (item) {
      // A planned session: give it the new preset and keep the time already spent.
      const old = duration();
      settings.mode = id;
      item.preset = id;
      saveSettings();
      savePlan();
      retime(old);
      return;
    }
    if (timer.running && !(await ui.confirm('Switch mode?', { text: 'This resets the timer that is running.', ok: 'Switch' }))) return;
    const wasRunning = timer.running;
    settings.mode = id;
    saveSettings();
    music.leave(timer.phase);
    if (plan[0]) { plan[0].preset = id; savePlan(); }
    timer = { phase: 'focus', running: false, endAt: 0, remaining: null, long: false, count: 0, itemId: plan[0]?.id || null };
    saveTimer();
    render();
    updateWakeLock();
    if (wasRunning) music.pause();
  }

  /* Ticks come from a worker so they keep coming when the tab is in the background. */
  const ticker = new Worker(URL.createObjectURL(new Blob(['setInterval(() => postMessage(0), 250);'], { type: 'text/javascript' })));
  ticker.onmessage = () => {
    const wait = countdownMs();
    if (wait != null && wait < 120000) music.precheck(`${currentItem().id}:${currentItem().at}`, currentItem().at);
    checkPlannedStart();
    completeDue();
    render();
    renderTrackTime();
    schedule.render();
  };
  // When a sleeping tab wakes up, catch up right away instead of waiting for the next tick.
  ['visibilitychange', 'focus', 'pageshow', 'resume', 'online'].forEach(e =>
    (e === 'visibilitychange' || e === 'resume' ? document : window).addEventListener(e, () => { completeDue(); render(); }));

  /* ---------- Rendering ---------- */
  let lastRender = '';
  let lastModes = '';
  let lastActive = null;
  const renderHooks = []; // mini timer, ambient sound
  const afterRender = () => renderHooks.forEach(fn => fn());
  function render() {
    const wait = countdownMs();
    const ms = wait ?? remainingMs();
    const text = wait != null ? formatLong(wait) : format(ms);
    const phaseName = wait != null ? `Starts ${startLabel(currentItem().at)}`
      : timer.phase === 'focus' ? 'Focus' : (timer.long ? 'Long break' : 'Break');
    const key = `${text}|${phaseName}|${timer.running}|${timer.count}|${settings.longBreak}|${settings.longEvery}|${activeModeId()}|${timer.itemId}|${duration()}`;
    if (key === lastRender) return;
    lastRender = key;

    el.timer.textContent = text;
    el.timer.classList.toggle('long', text.length > 5);
    el.phase.textContent = phaseName;
    renderDots();
    document.body.dataset.phase = timer.phase;
    document.body.classList.toggle('waiting', wait != null);
    el.fill.style.width = wait != null ? '0%' : `${(1 - ms / duration()) * 100}%`;
    el.start.textContent = wait != null ? 'Start now' : timer.running ? 'Pause' : (timer.remaining != null ? 'Resume' : 'Start');
    el.skip.disabled = el.reset.disabled = wait != null;
    el.extend.classList.toggle('off', !started());
    document.title = wait != null ? `Starts in ${text}` : started() ? `${text} · ${phaseName}` : 'Pomodoro';
    // Screen wake lock + keep-alive while the timer runs or counts down to the planned start.
    const active = timer.running || wait != null;
    if (active !== lastActive) { lastActive = active; updateWakeLock(); }
    const modesKey = `${activeModeId()}|${JSON.stringify(settings.customModes)}`;
    if (modesKey !== lastModes) {
      const changed = lastModes && lastModes.slice(lastModes.indexOf('|')) !== modesKey.slice(modesKey.indexOf('|'));
      lastModes = modesKey;
      renderModes();
      if (changed) schedule.rebuild();
    }
    syncIntent();
    renderStats();
    afterRender();
    // Timer stopped (e.g. schedule finished): bring the controls back.
    if (!active && document.body.classList.contains('idle')) wake();
  }

  /** The "What are you working on?" line shows the topic of the planned session, if there is one. */
  function syncIntent() {
    if (document.activeElement === el.intent) return;
    const value = currentItem() ? currentItem().topic : settings.intent;
    if (el.intent.value !== value) el.intent.value = value;
  }
  function setIntent(value) {
    const item = currentItem();
    if (item) { item.topic = value; savePlan(); }
    else { settings.intent = value; saveSettings(); }
  }

  /* One dot per session until the long break. */
  function renderDots() {
    const dots = $('dots');
    if (!settings.longBreak) { dots.innerHTML = ''; return; }
    const done = Math.min(timer.count || 0, settings.longEvery);
    let html = '';
    for (let i = 0; i < settings.longEvery; i++) {
      const cls = i < done ? 'done' : (i === done && timer.phase === 'focus' ? 'current' : '');
      html += `<i class="${cls}"></i>`;
    }
    dots.innerHTML = html;
    dots.title = `${done} of ${settings.longEvery} sessions until the long break`;
  }

  const fmtMinutes = min => {
    const h = Math.floor(min / 60), m = Math.round(min % 60);
    return h ? `${h} h ${String(m).padStart(2, '0')} min` : `${m} min`;
  };
  function renderStats() {
    const d = history[today()] || { sessions: 0, minutes: 0 };
    el.stats.textContent = `${d.sessions} ${d.sessions === 1 ? 'session' : 'sessions'} · ${fmtMinutes(d.minutes)} focused today`;
  }

  function renderModes() {
    el.modes.innerHTML = '';
    const active = activeModeId();
    const label = m => `${esc(m.name)}<small>${m.focus}/${m.break}</small>`;
    const tip = m => `${m.focus} min focus · ${m.break} min break · ${m.long} min long break`;
    PRESETS.forEach(m => {
      const b = document.createElement('button');
      b.className = 'mode' + (m.id === active ? ' active' : '');
      b.innerHTML = label(m);
      b.title = tip(m);
      b.onclick = () => { customBar.open(false); setMode(m.id); };
      el.modes.appendChild(b);
    });
    // "Custom": opens the bar with the user's own modes. Shows the one in use when it is one of them.
    const own = settings.customModes.find(m => m.id === active);
    const t = document.createElement('button');
    t.className = 'mode custom-toggle' + (own ? ' active' : '');
    t.id = 'customToggle';
    t.setAttribute('aria-expanded', String(customBar.isOpen()));
    t.setAttribute('aria-controls', 'customBar');
    t.innerHTML = (own ? label(own) : 'Custom') + CHEVRON;
    t.title = own ? tip(own) : 'Your own modes';
    t.onclick = () => customBar.open(!customBar.isOpen());
    el.modes.appendChild(t);
    customBar.render();
  }
  const CHEVRON = '<svg class="chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>';
  const esc = str => String(str ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* Own modes: the "Custom" button folds out a bar with them, plus "+" to make a new one. */
  const customBar = (() => {
    const bar = $('customBar');
    if (!bar) return { render() {}, open() {}, isOpen: () => false, edit() {} };
    const wrap = bar.parentElement;
    let open = false;
    const PENCIL = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4z"/><path d="M13.5 6.5l4 4"/></svg>';
    const PLUS = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';

    function render() {
      const toggle = $('customToggle');
      toggle?.setAttribute('aria-expanded', String(open));
      toggle?.classList.toggle('open', open);
      bar.hidden = !open;
      if (!open) return;
      const active = activeModeId();
      bar.innerHTML = '';
      for (const m of settings.customModes) {
        const chip = document.createElement('div');
        chip.className = 'cmode' + (m.id === active ? ' active' : '');
        chip.innerHTML = `<button type="button" class="cmode-pick">${esc(m.name)}<small>${m.focus}/${m.break}</small></button>` +
          `<button type="button" class="cmode-edit" aria-label="Edit ${esc(m.name)}" title="Edit">${PENCIL}</button>`;
        chip.title = `${m.focus} min focus · ${m.break} min break · ${m.long} min long break`;
        chip.querySelector('.cmode-pick').onclick = () => { openBar(false); setMode(m.id); };
        chip.querySelector('.cmode-edit').onclick = () => edit(m);
        bar.append(chip);
      }
      const add = document.createElement('button');
      add.type = 'button';
      add.className = 'cmode-add' + (settings.customModes.length ? '' : ' wide');
      add.title = add.ariaLabel = 'New mode';
      add.innerHTML = PLUS + (settings.customModes.length ? '' : '<span>New mode</span>');
      add.onclick = () => edit(null);
      bar.append(add);
      place();
    }

    // Starts under the "Custom" button and grows to the right; rows wrap when they don't fit.
    function place() {
      const toggle = $('customToggle');
      if (!open || !toggle) return;
      const gutter = 12;
      bar.style.maxWidth = `${Math.min(560, innerWidth - gutter * 2)}px`;
      bar.style.width = '';
      // Wrapped rows leave the box at full width: shrink it to the widest row.
      // (offset* sizes, because the opening animation scales the box.)
      const right = Math.max(...[...bar.children].map(c => c.offsetLeft + c.offsetWidth));
      bar.style.width = `${Math.ceil(right + parseFloat(getComputedStyle(bar).paddingRight) + 2)}px`;
      const w = bar.offsetWidth;
      const left = Math.max(gutter, Math.min(toggle.getBoundingClientRect().left - 4, innerWidth - gutter - w));
      bar.style.left = `${left - wrap.getBoundingClientRect().left}px`;
    }

    function openBar(on) {
      if (on === open) return;
      open = on;
      render();
    }

    document.addEventListener('pointerdown', e => {
      if (open && !e.target.closest('#customBar, #customToggle, .dialog-back')) openBar(false);
    }, true);
    addEventListener('resize', place);

    /* Make or change a mode: name and minutes. */
    function edit(m) {
      ui.closeMenu();
      const fields = [['focus', 'Focus', 5], ['break', 'Break', 1], ['long', 'Long break', 5]];
      const values = m ? { focus: m.focus, break: m.break, long: m.long } : { focus: 45, break: 10, long: 20 };
      const back = document.createElement('div');
      back.className = 'dialog-back';
      back.innerHTML = `<div class="dialog mode-dialog" role="dialog" aria-modal="true" aria-label="${m ? 'Edit mode' : 'New mode'}">
        <h3>${m ? 'Edit mode' : 'New mode'}</h3>
        <label class="dialog-label">Name
          <input type="text" class="dialog-input mode-name" maxlength="24" spellcheck="false" autocomplete="off" placeholder="e.g. Exam prep">
        </label>
        <div class="steppers">${fields.map(([k, label]) => `
          <div class="stepper" data-key="${k}"><span>${label}</span>
            <div class="step"><button type="button" class="step-btn" data-d="-1" aria-label="Less ${label.toLowerCase()}">−</button><input type="text" inputmode="numeric" maxlength="3" aria-label="${label} minutes"><button type="button" class="step-btn" data-d="1" aria-label="More ${label.toLowerCase()}">+</button></div>
            <small>min</small></div>`).join('')}
        </div>
        <div class="dialog-actions">
          ${m ? '<button type="button" class="btn dialog-delete">Delete</button>' : ''}
          <button type="button" class="btn dialog-cancel">Cancel</button><button type="button" class="btn dialog-ok">${m ? 'Save' : 'Create'}</button>
        </div>
      </div>`;
      const name = back.querySelector('.mode-name');
      name.value = m ? m.name : '';
      const shake = node => { node.focus(); node.classList.add('shake'); setTimeout(() => node.classList.remove('shake'), 400); };
      const clamp = v => Math.min(240, Math.max(1, Math.round(v)));
      for (const [k, , stepBy] of fields) {
        const box = back.querySelector(`.stepper[data-key="${k}"]`);
        const input = box.querySelector('input');
        input.value = values[k];
        input.addEventListener('change', () => {
          const v = Number(input.value);
          if (v >= 1) values[k] = clamp(v);
          input.value = values[k];
        });
        box.querySelectorAll('.step-btn').forEach(b => b.addEventListener('click', () => {
          const d = Number(b.dataset.d);
          const v = Number(input.value) >= 1 ? clamp(Number(input.value)) : values[k];
          // Steps of 5 snap to round numbers (12 → 15, not 17), but go down to 1 at the bottom.
          values[k] = clamp(stepBy > 1 ? (d > 0 ? Math.floor(v / stepBy) * stepBy + stepBy : Math.max(1, Math.ceil(v / stepBy) * stepBy - stepBy)) : v + d);
          input.value = values[k];
        }));
      }
      const previous = document.activeElement;
      const close = () => { back.remove(); previous?.focus?.(); };
      const save = () => {
        const n = name.value.trim();
        if (!n) return shake(name);
        for (const [k] of fields) {
          const input = back.querySelector(`.stepper[data-key="${k}"] input`);
          const v = Number(input.value);
          if (!(v >= 1 && v <= 240)) { toast('Use 1–240 minutes.'); return shake(input); }
          values[k] = clamp(v);
        }
        close();
        if (m) {
          const active = activeModeId() === m.id;
          const old = duration();
          Object.assign(m, { name: n, ...values });
          saveSettings();
          active ? retime(old) : render();
        } else {
          const id = newId();
          settings.customModes.push({ id, name: n, ...values });
          saveSettings();
          openBar(false);
          render();
          setMode(id);
        }
      };
      back.querySelector('.dialog-ok').onclick = save;
      back.querySelector('.dialog-cancel').onclick = close;
      back.querySelector('.dialog-delete')?.addEventListener('click', async () => {
        close();
        await remove(m);
      });
      back.addEventListener('pointerdown', e => { if (e.target === back) close(); });
      back.addEventListener('keydown', e => {
        e.stopPropagation();
        if (e.key === 'Escape') { e.preventDefault(); close(); }
        else if (e.key === 'Enter' && e.target.matches('input')) { e.preventDefault(); e.target.dispatchEvent(new Event('change')); save(); }
        else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          const box = e.target.closest('.stepper');
          if (box && e.target.matches('input')) { e.preventDefault(); box.querySelectorAll('.step-btn')[e.key === 'ArrowUp' ? 1 : 0].click(); }
        } else if (e.key === 'Tab') { // keep the focus inside the dialog
          const f = [...back.querySelectorAll('input, button')];
          const i = f.indexOf(document.activeElement);
          e.preventDefault();
          f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus();
        }
      });
      document.body.append(back);
      name.focus();
      name.select();
    }

    async function remove(m) {
      const planned = plan.some(i => i.preset === m.id);
      const ok = await ui.confirm(`Delete “${m.name}”?`, {
        text: planned ? 'Sessions in your schedule with this mode switch to Classic.' : '',
        ok: 'Delete', danger: true,
      });
      if (!ok) return;
      const active = activeModeId() === m.id;
      const old = duration();
      settings.customModes = settings.customModes.filter(x => x.id !== m.id);
      plan.forEach(i => { if (i.preset === m.id) i.preset = 'classic'; });
      if (settings.mode === m.id) settings.mode = 'classic';
      saveSettings();
      savePlan();
      active ? retime(old) : render();
      toast(`Deleted “${m.name}”.`);
    }

    return { render, open: openBar, isOpen: () => open, edit };
  })();

  function applyTheme() {
    document.documentElement.dataset.theme = settings.theme;
    document.querySelector('meta[name="theme-color"]').content = THEME_COLOR[settings.theme];
    document.querySelectorAll('#themeSeg button').forEach(b => b.classList.toggle('active', b.dataset.value === settings.theme));
    afterRender();
  }
  function cycleTheme() {
    settings.theme = THEMES[(THEMES.indexOf(settings.theme) + 1) % THEMES.length];
    saveSettings();
    applyTheme();
  }

  let toastTimer;
  function toast(msg, ms = 4000) {
    el.toast.textContent = msg;
    el.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.toast.classList.remove('show'), ms);
  }

  /* ---------- Sound, notifications, wake lock ---------- */
  let audioCtx;
  function chime(finishedPhase) {
    if (!settings.sound) return;
    try {
      audioCtx = audioCtx || new AudioContext();
      const notes = finishedPhase === 'focus' ? [660, 880, 1046] : [1046, 880, 660];
      notes.forEach((freq, i) => {
        const t = audioCtx.currentTime + i * 0.22;
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0, t);
        gain.gain.linearRampToValueAtTime(0.25, t + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 1.2);
        osc.connect(gain).connect(audioCtx.destination);
        osc.start(t);
        osc.stop(t + 1.3);
      });
    } catch {}
  }
  // Browsers only allow audio after a user gesture, so warm the context up on first interaction.
  document.addEventListener('pointerdown', () => {
    if (!audioCtx && settings.sound) { try { audioCtx = new AudioContext(); } catch {} }
    else if (audioCtx?.state === 'suspended') audioCtx.resume();
  }, { once: false, passive: true });

  function notify(body) {
    if (!settings.notify || !('Notification' in window) || Notification.permission !== 'granted') return;
    try { new Notification('Pomodoro', { body, icon: 'icon.svg', silent: true }); } catch {}
  }

  let wakeLock = null;
  let releaseWebLock = null;
  async function updateWakeLock() {
    // While the timer runs, hold a Web Lock: browsers avoid freezing background tabs that hold one.
    const busy = timer.running || countdownMs() != null;
    if (busy && !releaseWebLock && navigator.locks) {
      navigator.locks.request('pomodoro-running', () => new Promise(r => { releaseWebLock = r; })).catch(() => {});
    } else if (!busy && releaseWebLock) {
      releaseWebLock();
      releaseWebLock = null;
    }
    const want = settings.wake && busy && document.visibilityState === 'visible';
    try {
      if (want && !wakeLock && 'wakeLock' in navigator) {
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLock.addEventListener('release', () => { wakeLock = null; });
      } else if (!want && wakeLock) {
        await wakeLock.release();
        wakeLock = null;
      }
    } catch {}
  }
  document.addEventListener('visibilitychange', () => {
    updateWakeLock();
    if (document.visibilityState === 'visible') music.poll();
  });

  /* ---------- Idle: fade out controls while running ---------- */
  let idleTimer;
  function wake() {
    document.body.classList.remove('idle');
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      const typing = !!document.activeElement?.matches('input:not([type=checkbox]):not([type=range]), select, textarea');
      const busy = timer.running || countdownMs() != null;
      if (settings.autoHide && busy && !document.body.classList.contains('drawer-open') && !typing) {
        document.body.classList.add('idle');
      }
    }, 4000);
  }
  ['mousemove', 'pointerdown', 'keydown', 'touchstart'].forEach(e => document.addEventListener(e, wake, { passive: true }));

  /* ---------- Now playing (title + track time) ---------- */
  let track = null; // { progress, duration, playing, at }
  const clock = ms => {
    const t = Math.max(0, Math.floor(ms / 1000));
    return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
  };
  let lastState = null;
  const PLAY_SVG = '<svg viewBox="0 0 24 24"><path d="M7 5l12 7-12 7z"/></svg>';
  const PAUSE_SVG = '<svg viewBox="0 0 24 24"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z"/></svg>';
  /** Cover art of a track or episode; `small` for list thumbnails. */
  const artOf = (item, small) => {
    const imgs = item?.album?.images || item?.images || item?.show?.images || [];
    return (small ? imgs[imgs.length - 1] : imgs[1] || imgs[0])?.url || '';
  };
  const artistsOf = item => (item?.artists || (item?.show ? [item.show] : [])).map(a => a.name).join(', ');
  /** "Focus music", "Break music" or the session's own playlist, when Spotify plays one of ours. */
  function contextLabel(uri) {
    if (!uri) return '';
    const own = currentItem()?.music;
    if (own?.uri === uri) return own.name;
    if (settings.playlists.focus?.uri === uri) return settings.playlists.focus.name;
    if (settings.playlists.break?.uri === uri) return settings.playlists.break.name;
    return '';
  }

  function showTrack(st) {
    lastState = st;
    const card = $('npCard');
    if (!st?.item) {
      track = null;
      el.nowPlaying.hidden = card.hidden = true;
      coverTint.set('');
      return;
    }
    const extended = settings.npStyle === 'extended';
    const artists = artistsOf(st.item);
    $('npTitle').textContent = artists ? `${st.item.name} — ${artists}` : st.item.name;
    el.nowPlaying.classList.toggle('paused', !st.is_playing);
    el.nowPlaying.hidden = extended;
    const changed = track?.uri !== st.item.uri;
    track = { progress: st.progress_ms || 0, duration: st.item.duration_ms || 0, playing: !!st.is_playing, at: Date.now(), uri: st.item.uri };

    card.hidden = !extended;
    card.classList.toggle('paused', !st.is_playing);
    setText($('npSong'), st.item.name);
    setText($('npArtist'), [artists, contextLabel(st.context?.uri)].filter(Boolean).join(' · '));
    setText($('npDevice'), st.device?.name || '');
    const art = artOf(st.item);
    const coverEl = $('npCover');
    if (coverEl.dataset.src !== art) {
      coverEl.dataset.src = art;
      coverEl.style.backgroundImage = art ? `url("${art}")` : '';
      coverEl.innerHTML = art ? '' : NOTE_ICON;
    }
    const play = $('npPlay');
    const icon = st.is_playing ? 'pause' : 'play';
    if (play.dataset.icon !== icon) { play.dataset.icon = icon; play.innerHTML = st.is_playing ? PAUSE_SVG : PLAY_SVG; }
    if (changed || nowPlayingCard.stale()) nowPlayingCard.trackChanged(st.item);
    coverTint.set(settings.coverTint ? artOf(st.item, false) : '');
    renderTrackTime();
  }
  let trackEndPoll = null;
  function renderTrackTime() {
    if (!track) return;
    const pos = track.progress + (track.playing ? Date.now() - track.at : 0);
    const shown = Math.min(pos, track.duration || pos);
    $('npTime').textContent = track.duration ? `${clock(shown)} / ${clock(track.duration)}` : clock(shown);
    if (settings.npStyle === 'extended') {
      setText($('npPos'), clock(shown));
      setText($('npDur'), clock(track.duration));
      $('npFill').style.width = track.duration ? `${(shown / track.duration) * 100}%` : '0%';
    }
    // Song is over: ask Spotify for the next one instead of waiting for the regular poll.
    if (track.playing && track.duration && pos > track.duration + 1500 && trackEndPoll !== track.uri) {
      trackEndPoll = track.uri;
      music.poll();
    }
  }

  /* ---------- Spotify integration ---------- */
  const playlistId = uri => (uri || '').split(':').pop();
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  const music = (() => {
    let queue = Promise.resolve();
    let loadedPhase = null; // whose playlist is currently loaded on the device
    let ours = false;       // true while music we started is (probably) playing
    let pollTimer = null;
    let restoreVolume = null; // volume to return to after a fade-out
    let fadeDevice = null;
    let device = null;        // the device actually in use (the saved one, or a fallback)
    let loadedPl = null;      // the playlist/album that was started last
    let checkedFor = '';      // planned start that the device check already ran for

    const FADE_STEPS = 6;
    const FADE_STEP_MS = 350;

    /** Lowers the volume gradually. Only on devices that allow volume control (not iPhones). */
    async function fadeOut() {
      if (!settings.fade || !ours || restoreVolume != null) return;
      try {
        const st = await Spotify.state();
        const d = st?.device;
        if (!st?.is_playing || !d?.supports_volume || !(d.volume_percent > 5)) return;
        restoreVolume = d.volume_percent;
        fadeDevice = d.id;
        for (let i = 1; i <= FADE_STEPS; i++) {
          await Spotify.volume(restoreVolume * (1 - i / FADE_STEPS), fadeDevice);
          await sleep(FADE_STEP_MS);
        }
      } catch {
        await restore();
      }
    }

    async function fadeIn() {
      if (restoreVolume == null) return;
      const target = restoreVolume;
      try {
        for (let i = 1; i <= FADE_STEPS; i++) {
          await sleep(FADE_STEP_MS);
          await Spotify.volume(target * (i / FADE_STEPS), fadeDevice);
        }
        restoreVolume = null;
      } catch {
        await restore();
      }
    }

    async function restore() {
      if (restoreVolume == null) return;
      const target = restoreVolume;
      restoreVolume = null;
      await Spotify.volume(target, fadeDevice).catch(() => {});
    }

    const active = () => settings.music && Spotify.isConnected();

    function enqueue(fn) {
      if (!active()) return;
      queue = queue.then(fn).catch(handleError);
    }

    function handleError(err) {
      console.warn('[spotify]', err);
      if (err.status === 404) toast('No active Spotify device. Open Spotify on your phone or computer, then pick it in Settings.', 6000);
      else if (err.status === 403) toast('Spotify refused playback control (Spotify Premium is required).', 6000);
      else if (err.status === 401) toast('Spotify session expired — please reconnect in Settings.', 6000);
      else toast(err.message || 'Spotify request failed.');
    }

    /** The music for a phase: a planned session's own playlist wins over the focus music. */
    function playlistFor(phase) {
      if (phase === 'focus' && settings.sessionMusic && currentItem()?.music) return currentItem().music;
      return settings.playlists[phase];
    }

    /** "Separate volume for focus and breaks": glide to the phase's level. False when not possible. */
    async function applyPhaseVolume(phase) {
      const pv = settings.phaseVolume;
      if (!pv.on) return false;
      const saved = restoreVolume;
      try {
        const st = await Spotify.state();
        const d = st?.device;
        if (!d?.supports_volume) return false; // e.g. iPhones
        const target = pv[phase === 'focus' ? 'focus' : 'break'];
        const from = d.volume_percent ?? target;
        restoreVolume = null;
        const steps = settings.fade && Math.abs(target - from) > 4 ? FADE_STEPS : 1;
        for (let i = 1; i <= steps; i++) {
          await Spotify.volume(from + (target - from) * (i / steps), d.id);
          if (i < steps) await sleep(FADE_STEP_MS);
        }
        return true;
      } catch {
        restoreVolume = saved;
        return false;
      }
    }

    async function savePosition(phase) {
      const pl = loadedPl;
      if (!pl || settings.order[phase] !== 'continuous') return;
      const st = await Spotify.state();
      if (st?.item && playlistId(st.context?.uri) === pl.id) {
        positions[pl.id] = { trackUri: st.item.uri, progressMs: st.progress_ms || 0 };
        savePositions();
      }
    }

    /**
     * Another device to play on when the chosen one isn't available (e.g. the phone's Spotify
     * app was closed): the active device, otherwise the first one that is online.
     */
    async function fallbackDevice(skip) {
      const list = await Spotify.devices().catch(() => []);
      const usable = list.filter(d => d.id !== skip && !d.is_restricted);
      return usable.find(d => d.is_active) || usable[0] || null;
    }

    /** Runs a playback request; on "no such / no active device" it retries once on a fallback device. */
    async function onDevice(fn) {
      try {
        return await fn(device ?? settings.deviceId);
      } catch (err) {
        if (err.status !== 404) throw err;
        const fb = await fallbackDevice(device ?? settings.deviceId);
        if (!fb) throw err;
        device = fb.id;
        toast(settings.deviceId
          ? `${settings.deviceName || 'Your Spotify device'} isn't available — playing on ${fb.name} instead.`
          : `Playing on ${fb.name}.`, 6000);
        return await fn(device);
      }
    }

    /** Shortly before a planned start: make sure there is a Spotify device to play on. */
    async function precheck(key, at) {
      if (!active() || checkedFor === key) return;
      checkedFor = key;
      const list = await Spotify.devices().catch(() => null);
      if (!list) return;
      const when = clockTime(at);
      if (!list.length) {
        toast(`Spotify isn't open on any device — open it on your phone so the music can start at ${when}.`, 10000);
        notify(`Open Spotify on your phone — your session starts at ${when}.`);
        return;
      }
      if (settings.deviceId && !list.some(d => d.id === settings.deviceId)) {
        const fb = list.find(d => d.is_active) || list[0];
        toast(`${settings.deviceName || 'Your Spotify device'} is offline — open Spotify there, or the music plays on ${fb.name} at ${when}.`, 10000);
        notify(`${settings.deviceName || 'Your Spotify device'} is offline — open Spotify there before ${when}.`);
      }
    }

    async function playPhase(phase, pl = playlistFor(phase)) {
      if (!pl) {
        // No playlist for this phase: silence.
        if (ours) await Spotify.pause(device ?? settings.deviceId).catch(() => {});
        loadedPhase = null;
        ours = false;
        return;
      }
      device = null; // try the chosen device again for every new playlist
      const order = settings.order[phase];
      const body = { context_uri: pl.uri };
      const saved = positions[pl.id];
      if (order === 'continuous' && saved) {
        body.offset = { uri: saved.trackUri };
        body.position_ms = saved.progressMs;
      } else if (order === 'shuffle' && pl.total > 1) {
        body.offset = { position: Math.floor(Math.random() * pl.total) };
      }
      await onDevice(async id => {
        try {
          await Spotify.play(id, body);
        } catch (err) {
          // The saved track may have been removed from the playlist – start from the top instead.
          if (!body.offset || [401, 403, 404].includes(err.status)) throw err;
          await Spotify.play(id, { context_uri: pl.uri });
        }
      });
      device ??= settings.deviceId;
      loadedPhase = phase;
      loadedPl = pl;
      ours = true;
      await sleep(350);
      await Spotify.shuffle(order === 'shuffle', device).catch(() => {});
      await Spotify.repeat('context', device).catch(() => {});
      setTimeout(poll, 1500);
    }

    async function poll() {
      clearTimeout(pollTimer);
      if (!Spotify.isConnected()) { showTrack(null); return; }
      try {
        const st = await Spotify.state();
        if (st?.item) {
          showTrack(st);
          el.nowPlaying.title = st.device?.name ? `Playing on ${st.device.name}` : '';
          // Keep "continue where I left off" positions fresh.
          if (active() && st.is_playing && loadedPhase) {
            const pl = loadedPl;
            if (pl && settings.order[loadedPhase] === 'continuous' && playlistId(st.context?.uri) === pl.id) {
              positions[pl.id] = { trackUri: st.item.uri, progressMs: st.progress_ms || 0 };
              savePositions();
            }
          }
        } else {
          showTrack(null);
        }
      } catch {}
      if (document.visibilityState === 'visible') pollTimer = setTimeout(poll, settings.npStyle === 'extended' ? 10000 : 15000);
    }

    return {
      poll,
      onStart(phase) {
        enqueue(async () => {
          try {
            if (loadedPhase === phase && loadedPl?.uri === playlistFor(phase)?.uri) { await onDevice(id => Spotify.resume(id)); ours = true; }
            else await playPhase(phase);
          } finally {
            if (ours) { if (!(await applyPhaseVolume(phase))) await fadeIn(); }
            else await restore();
          }
        });
      },
      leave(phase) {
        enqueue(async () => {
          if (loadedPhase === phase) {
            await fadeOut();
            await savePosition(phase);
          }
          loadedPhase = null;
        });
      },
      pause() {
        enqueue(async () => {
          if (!ours) return restore();
          await fadeOut();
          ours = false;
          try {
            await Spotify.pause(device ?? settings.deviceId).catch(err => { if (err.status !== 403 && err.status !== 404) throw err; });
          } finally {
            await restore();
          }
        });
      },
      test(phase) {
        if (!settings.playlists[phase]) return toast(`Pick a ${phase} playlist first.`);
        queue = queue.then(() => playPhase(phase, settings.playlists[phase])).then(() => toast(`Playing your ${phase} playlist.`)).catch(handleError);
      },
      forget() { loadedPhase = null; loadedPl = null; ours = false; device = null; },
      /** Play/pause button on the now-playing card (only the music, not the timer). */
      toggle() {
        queue = queue.then(async () => {
          if (lastState?.is_playing) {
            await Spotify.pause(device ?? settings.deviceId);
            ours = false;
          } else {
            await onDevice(id => Spotify.resume(id));
            ours = !!loadedPhase;
          }
          await sleep(300);
          await poll();
        }).catch(handleError);
      },
      skip(dir) {
        queue = queue.then(async () => {
          await onDevice(id => (dir > 0 ? Spotify.next(id) : Spotify.previous(id)));
          await sleep(450);
          await poll();
        }).catch(handleError);
      },
      /** A volume slider moved: apply it right away when that phase's music is playing. */
      volumeChanged(phase) {
        if (!active() || !ours || loadedPhase !== phase || !settings.phaseVolume.on) return;
        enqueue(() => applyPhaseVolume(phase));
      },
      /** A planned session got new music while it is playing: switch over. */
      sessionMusicChanged() {
        if (!timer.running || timer.phase !== 'focus' || !active()) return;
        this.leave('focus');
        this.onStart('focus');
      },
      precheck,
    };
  })();

  /* ---------- Now-playing card: like, skip and the queue ("Up next") ---------- */
  const nowPlayingCard = (() => {
    let likedFor = '';   // track id whose "liked" state is shown
    let queueFor = '';   // track uri the queue was loaded for
    const like = $('npLike');
    const queueBtn = $('npQueueBtn');
    const queueBox = $('npQueue');
    const trackId = () => (lastState?.item?.type === 'track' ? lastState.item.id : '');

    async function loadLiked(id) {
      likedFor = id;
      like.hidden = !id;
      like.setAttribute('aria-pressed', 'false');
      if (!id || Spotify.hasScope('user-library-read') !== true) return;
      try {
        const saved = await Spotify.isSaved(id);
        if (likedFor === id) like.setAttribute('aria-pressed', String(saved));
      } catch {}
    }

    async function toggleLike() {
      const id = trackId();
      if (!id) return;
      if (Spotify.hasScope('user-library-modify') !== true) {
        return toast('To save songs, connect Spotify once more: Settings → Disconnect → Connect Spotify.', 7000);
      }
      const on = like.getAttribute('aria-pressed') !== 'true';
      like.setAttribute('aria-pressed', String(on));
      try {
        await Spotify.save(id, on);
        toast(on ? 'Saved to your Liked Songs.' : 'Removed from your Liked Songs.');
      } catch (err) {
        like.setAttribute('aria-pressed', String(!on));
        toast(err.status === 403 ? 'Spotify did not allow saving — connect Spotify once more in Settings.' : (err.message || 'Could not save the song.'));
      }
    }

    async function loadQueue() {
      const uri = lastState?.item?.uri || '';
      queueFor = uri;
      const ul = $('npQueueList');
      try {
        const items = (await Spotify.queue()).slice(0, 3);
        if (queueFor !== uri) return;
        ul.innerHTML = items.length ? '' : '<li class="empty">Nothing queued.</li>';
        for (const it of items) {
          const li = document.createElement('li');
          li.innerHTML = '<i class="c"></i><span><b></b><small></small></span><span class="len"></span>';
          const art = artOf(it, true);
          if (art) li.querySelector('.c').style.backgroundImage = `url("${art}")`;
          li.querySelector('b').textContent = it.name;
          li.querySelector('small').textContent = artistsOf(it);
          li.querySelector('.len').textContent = it.duration_ms ? clock(it.duration_ms) : '';
          ul.append(li);
        }
      } catch {
        if (queueFor === uri) ul.innerHTML = '<li class="empty">Could not load the queue.</li>';
      }
    }

    function setQueueOpen(open) {
      settings.npQueueOpen = open;
      saveSettings();
      queueBox.hidden = !open;
      queueBtn.setAttribute('aria-expanded', String(open));
      queueBtn.title = open ? 'Hide up next' : 'Up next';
      if (open && queueFor !== lastState?.item?.uri) loadQueue();
    }

    like.onclick = toggleLike;
    $('npPrev').onclick = () => music.skip(-1);
    $('npNext').onclick = () => music.skip(1);
    $('npPlay').onclick = () => music.toggle();
    queueBtn.onclick = () => setQueueOpen(queueBox.hidden);
    queueBox.hidden = !settings.npQueueOpen;
    queueBtn.setAttribute('aria-expanded', String(!!settings.npQueueOpen));

    return {
      trackChanged(item) {
        if (settings.npStyle !== 'extended') { likedFor = queueFor = ''; return; }
        loadLiked(item.type === 'track' ? item.id : '');
        if (settings.npQueueOpen) loadQueue();
      },
      /** The card was hidden (simple style) while the song changed. */
      stale: () => settings.npStyle === 'extended' && likedFor !== trackId(),
    };
  })();

  /* ---------- Background colour from the album cover ---------- */
  const coverTint = (() => {
    let current = '';
    const cache = new Map();

    /** Average colour of the cover, with colourful pixels counting more than grey ones. */
    function colourOf(url) {
      if (cache.has(url)) return Promise.resolve(cache.get(url));
      return new Promise(resolve => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
          try {
            const size = 24;
            const canvas = document.createElement('canvas');
            canvas.width = canvas.height = size;
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            ctx.drawImage(img, 0, 0, size, size);
            const data = ctx.getImageData(0, 0, size, size).data;
            let r = 0, g = 0, b = 0, total = 0;
            for (let i = 0; i < data.length; i += 4) {
              const [pr, pg, pb] = [data[i], data[i + 1], data[i + 2]];
              const w = 0.05 + (Math.max(pr, pg, pb) - Math.min(pr, pg, pb)) / 255;
              r += pr * w; g += pg * w; b += pb * w; total += w;
            }
            const rgb = [r / total, g / total, b / total];
            cache.set(url, rgb);
            resolve(rgb);
          } catch { resolve(null); } // the image did not allow reading its pixels
        };
        img.onerror = () => resolve(null);
        img.src = url;
      });
    }

    /** Same hue, but dark enough for white text: a deep background like the themes'. */
    function shades([r, g, b]) {
      r /= 255; g /= 255; b /= 255;
      const max = Math.max(r, g, b), min = Math.min(r, g, b);
      let h = 0;
      const d = max - min;
      if (d) {
        if (max === r) h = ((g - b) / d) % 6;
        else if (max === g) h = (b - r) / d + 2;
        else h = (r - g) / d + 4;
      }
      h = Math.round(h * 60 + 360) % 360;
      const l = (max + min) / 2;
      const sat = d ? d / (1 - Math.abs(2 * l - 1)) : 0;
      const s = Math.round(Math.min(sat, 0.7) * 100);
      return { bg1: `hsl(${h} ${s}% 8%)`, bg2: `hsl(${h} ${s}% 22%)`, panel: `hsl(${h} ${s}% 13%)` };
    }

    function apply(vars) {
      const style = document.body.style;
      for (const key of ['bg1', 'bg2', 'panel']) {
        if (vars) style.setProperty(`--${key}`, vars[key]);
        else style.removeProperty(`--${key}`);
      }
      document.body.classList.toggle('tinted', !!vars);
    }

    return {
      set(url) {
        if (url === current) return;
        current = url;
        if (!url) return apply(null);
        colourOf(url).then(rgb => { if (current === url) apply(rgb ? shades(rgb) : null); });
      },
    };
  })();

  /* ---------- Panels (bottom right) ---------- */
  const X_ICON = '<svg viewBox="0 0 24 24"><path d="M7 7l10 10M17 7L7 17"/></svg>';
  const GRIP_ICON = '<svg viewBox="0 0 24 24"><path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01" stroke-width="3"/></svg>';
  const setText = (node, text) => { if (node.textContent !== text) node.textContent = text; };
  const clockTime = t => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

  const panels = (() => {
    function show(name) {
      if (name) document.body.dataset.panel = name;
      else delete document.body.dataset.panel;
      settings.panel = name || '';
      saveSettings();
      for (const [id, n] of [['planBtn', 'plan'], ['statsBtn', 'stats']]) {
        $(id).classList.toggle('active', name === n);
        $(id).setAttribute('aria-expanded', String(name === n));
      }
      if (name === 'plan') schedule.render();
      else templates.close();
      if (name === 'stats') weekStats.render();
    }
    const current = () => document.body.dataset.panel || '';
    return {
      toggle: name => show(current() === name ? '' : name),
      close: () => show(''),
      restore: () => show(['plan', 'stats'].includes(settings.panel) ? settings.panel : ''),
      current,
    };
  })();

  /* Schedule: a timetable of the planned sessions with clock times. */
  const schedule = (() => {
    const GHOST_MS = 5000;   // finished rows stay this long, then slide out
    let ghosts = [];
    const rowEls = new Map();
    const list = $('planList');
    const ms = min => (min * 60000) / SPEED;

    /** Start/end times for the current phase and everything planned after it. */
    function project() {
      if (!plan.length) return [];
      const rows = [];
      const now = Date.now();
      const cur = currentItem();
      let end0 = timer.running ? timer.endAt : now + remainingMs();
      // The first session waits for the planned start time.
      if (cur && timer.phase === 'focus' && !started() && cur.at > now) end0 += cur.at - now;
      const first = cur || { id: 'free', preset: activeModeId(), topic: settings.intent, free: true };
      let count = timer.count || 0;
      let t = end0;
      const breakAfter = item => {
        count += 1;
        const long = settings.longBreak && count >= settings.longEvery;
        if (long) count = 0;
        const p = presetById(item.preset);
        const min = long ? p.long : p.break;
        rows.push({ key: `${item.id}:break`, kind: 'break', item, long, min, start: t, end: t + ms(min) });
        t += ms(min);
      };
      if (timer.phase === 'focus') {
        rows.push({ key: `${first.id}:focus`, kind: 'focus', item: first, min: minutesOf(duration()), start: end0 - duration(), end: end0, active: true });
        if (first !== plan[plan.length - 1]) breakAfter(first); // no break after the last session
      } else {
        rows.push({ key: `${first.id}:break`, kind: 'break', item: first, long: timer.long, min: minutesOf(duration()), start: end0 - duration(), end: end0, active: true });
        if (timer.long) count = 0;
      }
      for (const item of cur ? plan.slice(1) : plan) {
        // A session with its own start time leaves a free gap before it.
        if (item.at > t) {
          if (rows.length) rows.push({ key: `${item.id}:gap`, kind: 'gap', item, min: minutesOf(item.at - t), start: t, end: item.at });
          t = item.at;
        }
        const min = presetById(item.preset).focus;
        rows.push({ key: `${item.id}:focus`, kind: 'focus', item, min, start: t, end: t + ms(min) });
        t += ms(min);
        if (item !== plan[plan.length - 1]) breakAfter(item);
      }
      return rows;
    }

    /** Called right before the timer leaves a phase: keep its row visible for a moment. */
    function retire() {
      const row = project().find(r => r.active);
      if (!row) return;
      const now = Date.now();
      ghosts.push({ ...row, active: false, past: true, end: Math.min(row.end, now), endedAt: now });
    }

    const canRemove = item => !(item.id === timer.itemId && (started() || timer.phase === 'break'));
    const movable = item => !item.free && plan.includes(item) && canRemove(item);

    /** Moves a session to another place in the plan (a session that has begun stays first). */
    function moveTo(item, index) {
      const from = plan.indexOf(item);
      const min = plan[0] && !movable(plan[0]) ? 1 : 0;
      index = Math.max(min, Math.min(plan.length - 1, index));
      if (from < 0 || index === from || !movable(item)) return false;
      const head = plan[0];
      const adopted = timer.itemId === head.id;
      plan.splice(from, 1);
      plan.splice(index, 0, item);
      // The idle timer belongs to whichever session is first now.
      if (adopted && plan[0] !== head) { timer.itemId = plan[0].id; saveTimer(); syncIntent(); }
      savePlan();
      render();
      lastRender = '';
      return true;
    }

    let drag = null;
    function startDrag(e, li) {
      if (e.button > 0 || !movable(li._row.item)) return;
      e.preventDefault();
      // Window listeners: the row element moves around in the DOM while it is dragged.
      window.addEventListener('pointermove', moveDrag);
      window.addEventListener('pointerup', endDrag);
      window.addEventListener('pointercancel', endDrag);
      drag = { item: li._row.item, li, grab: e.clientY - li.getBoundingClientRect().top };
      li.classList.add('dragging');
      list.classList.add('reordering');
    }
    function moveDrag(e) {
      if (!drag) return;
      const y = e.clientY;
      // New place = number of other sessions whose middle is above the pointer.
      const min = plan[0] && !movable(plan[0]) ? 1 : 0;
      let index = min;
      for (const item of plan.slice(min)) {
        if (item === drag.item) continue;
        const row = rowEls.get(`${item.id}:focus`);
        if (!row) continue;
        const r = row.getBoundingClientRect();
        if (y > r.top + r.height / 2) index++;
      }
      moveTo(drag.item, index);
      const li = rowEls.get(`${drag.item.id}:focus`) || drag.li;
      li.style.transform = '';
      const box = li.getBoundingClientRect(), bounds = list.getBoundingClientRect();
      const top = Math.max(bounds.top, Math.min(bounds.bottom - box.height, y - drag.grab)); // stay inside the list
      li.style.transform = `translateY(${top - box.top}px)`;
      drag.li = li;
    }
    function endDrag() {
      window.removeEventListener('pointermove', moveDrag);
      window.removeEventListener('pointerup', endDrag);
      window.removeEventListener('pointercancel', endDrag);
      if (!drag) return;
      drag.li.classList.remove('dragging');
      drag.li.style.transform = '';
      list.classList.remove('reordering');
      drag = null;
      render();
    }

    function createRow(r) {
      const li = document.createElement('li');
      li.className = `plan-row ${r.kind}`;
      li.dataset.kind = r.kind;
      // Rows that move around (reordering) shouldn't replay their entry animation.
      li.addEventListener('animationend', () => li.classList.add('in'), { once: true });
      if (r.kind !== 'focus') {
        li.innerHTML = '<div class="when"><span class="t1"></span><span class="t2"></span></div><div class="what"><span class="label"></span></div>';
        return li;
      }
      li.innerHTML = `<div class="when"><input class="start-input" type="text" inputmode="numeric" maxlength="5" placeholder="hh:mm" spellcheck="false" autocomplete="off" aria-label="Start time" title="Start time (24 h) — the schedule starts automatically then" hidden><span class="t1"></span><span class="t2"></span></div>
        <div class="what">
          <input class="topic" type="text" maxlength="80" placeholder="Topic" aria-label="Session topic">
          <div class="meta"><select class="preset" aria-label="Session preset"></select><span class="len"></span><button class="music-chip empty" type="button" hidden></button></div>
        </div>
        <div class="acts">
          <button class="icon-btn del" title="Remove session" aria-label="Remove session">${X_ICON}</button>
          <button class="icon-btn grip" title="Drag to reorder (or use ↑ ↓)" aria-label="Move session">${GRIP_ICON}</button>
        </div>`;
      const select = li.querySelector('.preset');
      for (const m of modes()) select.append(new Option(m.name, m.id));
      ui.enhance(select);
      const topic = li.querySelector('.topic');
      topic.addEventListener('input', () => {
        const item = li._row.item;
        if (item.free || item === currentItem()) setIntent(topic.value);
        else { item.topic = topic.value; savePlan(); }
        syncIntent();
      });
      topic.addEventListener('keydown', e => { if (e.key === 'Enter') topic.blur(); });
      select.addEventListener('change', () => setPreset(li._row.item, select.value));
      li.querySelector('.music-chip').addEventListener('click', () => pickMusic(li._row.item));
      li.querySelector('.del').addEventListener('click', () => remove(li._row.item));
      const grip = li.querySelector('.grip');
      grip.addEventListener('pointerdown', e => startDrag(e, li));
      grip.addEventListener('keydown', e => {
        const by = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
        if (!by) return;
        e.preventDefault();
        const item = li._row.item;
        moveTo(item, plan.indexOf(item) + by);
        grip.focus();
      });
      const startInput = li.querySelector('.start-input');
      startInput.addEventListener('change', () => changeStart(li._row.item, startInput.value));
      startInput.addEventListener('keydown', e => { if (e.key === 'Enter') startInput.blur(); });
      return li;
    }

    function updateRow(li, r) {
      li._row = r;
      li.classList.toggle('active', !!r.active);
      li.classList.toggle('past', !!r.past);
      li.classList.toggle('leaving', !!r.leaving);
      setText(li.querySelector('.t1'), clockTime(r.start));
      setText(li.querySelector('.t2'), clockTime(r.end));
      if (r.kind === 'gap') {
        setText(li.querySelector(".label"), `Free · ${r.min >= 60 && r.min % 60 === 0 ? `${r.min / 60} h` : fmtMinutes(r.min)}`);
        return;
      }
      if (r.kind === 'break') {
        setText(li.querySelector('.label'), `${r.long ? 'Long break' : 'Break'} · ${r.min} min`);
        return;
      }
      const topic = li.querySelector('.topic');
      const value = r.item.free ? settings.intent : r.item.topic;
      if (document.activeElement !== topic && topic.value !== value) topic.value = value;
      topic.readOnly = !!r.past;
      const select = li.querySelector('.preset');
      const presetId = r.item.free ? activeModeId() : r.item.preset;
      if (select.value !== presetId) select.value = presetId;
      select.disabled = !!r.past || !!r.item.free;
      setText(li.querySelector('.len'), `${r.min} min`);
      const chip = li.querySelector('.music-chip');
      chip.hidden = !settings.sessionMusic || !!r.item.free;
      chip.disabled = !!r.past;
      const m = r.item.music;
      const chipKey = m ? `${m.id}|${m.image}` : '';
      if (chip.dataset.key !== chipKey || !chip.innerHTML) {
        chip.dataset.key = chipKey;
        chip.classList.toggle('empty', !m);
        chip.innerHTML = m ? `${cover(m.image)}<span>${esc(m.name)}</span>` : '+ Music';
        chip.title = m ? `Music: ${m.name} — click to change` : 'Choose music for this session';
      }
      li.querySelector('.del').hidden = !!r.past || !!r.item.free || !canRemove(r.item);
      li.querySelector('.grip').hidden = !!r.past || !movable(r.item) || plan.filter(movable).length < 2;
      // Every upcoming session can get its own start time (e.g. 16:00 after a free afternoon).
      const editable = !r.past && !r.item.free && !(r.item === currentItem() && (started() || timer.phase === 'break'));
      const startInput = li.querySelector('.start-input');
      startInput.hidden = !editable;
      li.querySelector('.t1').hidden = editable;
      li.classList.toggle('scheduled', editable && r.item.at > Date.now());
      if (editable && document.activeElement !== startInput) {
        const d = new Date(r.start);
        const value = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
        if (startInput.value !== value) startInput.value = value;
      }
    }

    function changeStart(item, value) {
      if (!value.trim()) return setItemStart(item, null);
      // Accepts 14:30, 14.30, 1430, 930, 9
      const match = value.trim().match(/^(\d{1,2})(?:[:.h ]?(\d{2}))?$/);
      const h = match ? Number(match[1]) : NaN, m = match ? Number(match[2] || 0) : NaN;
      if (!(h <= 23 && m <= 59)) return toast('Use a time like 14:30.');
      const d = new Date();
      d.setHours(h, m, 0, 0);
      if (d.getTime() < Date.now() - 60000) d.setDate(d.getDate() + 1); // a time that has passed means tomorrow
      if (d.getTime() <= Date.now()) return setItemStart(item, null);
      setItemStart(item, d.getTime());
      const first = item === plan[0];
      toast(settings.autoStartPlan
        ? `${first ? 'Starts' : 'This session starts'} ${startLabel(item.at)} — the timer and music start by themselves.`
        : `Planned to start ${startLabel(item.at)}.`);
    }

    function render() {
      const now = Date.now();
      ghosts = ghosts.filter(g => now - g.endedAt < GHOST_MS + 700);
      if (panels.current() !== 'plan') return;
      const live = project();
      const liveKeys = new Set(live.map(r => r.key));
      const rows = [
        ...ghosts.filter(g => !liveKeys.has(g.key)).map(g => ({ ...g, leaving: now - g.endedAt >= GHOST_MS })),
        ...live,
      ];
      const wanted = new Set(rows.map(r => r.key));
      for (const [key, li] of rowEls) if (!wanted.has(key)) { li.remove(); rowEls.delete(key); }
      rows.forEach((r, i) => {
        let li = rowEls.get(r.key);
        if (li && li.dataset.kind !== r.kind) { li.remove(); li = null; }
        if (!li) { li = createRow(r); rowEls.set(r.key, li); }
        updateRow(li, r);
        if (list.children[i] !== li) list.insertBefore(li, list.children[i] || null);
      });
      $('planEmpty').hidden = plan.length > 0;
      $('planClear').hidden = plan.length === 0;
      const sessions = `${plan.length} ${plan.length === 1 ? 'session' : 'sessions'}`;
      const starts = plan[0]?.at > now && planNotBegun() ? `Starts ${startLabel(plan[0].at)} · ` : '';
      setText($('planSummary'), live.length ? `${starts}${sessions} · done at ${clockTime(live[live.length - 1].end)}` : 'Nothing planned yet');
      $('planNow').hidden = !plan.some(item => item.at);
    }

    function add() {
      const item = { id: newId(), preset: activeModeId(), topic: '' };
      plan.push(item);
      // The first planned session takes over the focus phase that is on the clock right now.
      if (plan.length === 1 && timer.phase === 'focus' && !timer.itemId) {
        timer.itemId = item.id;
        item.topic = settings.intent;
        saveTimer();
      }
      savePlan();
      render();
      const li = rowEls.get(`${item.id}:focus`);
      if (li) {
        li.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        if (!item.topic) li.querySelector('.topic').focus();
      }
    }

    function pickMusic(item) {
      if (!Spotify.isConnected()) return toast('Connect Spotify in Settings first.');
      picker.open('focus', {
        title: item.topic ? `Music for “${item.topic}”` : 'Music for this session',
        current: item.music || null,
        onChoose: p => {
          if (p) item.music = p;
          else delete item.music;
          savePlan();
          render();
          if (item === currentItem()) music.sessionMusicChanged();
          toast(p ? `This session plays ${p.name}.` : 'This session uses the standard focus music.');
        },
      });
    }

    function setPreset(item, id) {
      if (item === currentItem()) {
        const old = duration();
        item.preset = id;
        savePlan();
        retime(old);
      } else {
        item.preset = id;
        savePlan();
      }
      render();
    }

    function remove(item) {
      const i = plan.indexOf(item);
      if (i < 0 || !canRemove(item)) return;
      plan.splice(i, 1);
      savePlan();
      if (timer.itemId === item.id) {
        timer.itemId = plan[0]?.id || null;
        saveTimer();
      }
      render();
      lastRender = '';
    }

    async function clear() {
      if (!plan.length || !(await ui.confirm('Clear the schedule?', { text: 'All planned sessions are removed.', ok: 'Clear', danger: true }))) return;
      const keep = currentItem() && (started() || timer.phase === 'break') ? [plan[0]] : [];
      plan.splice(0, plan.length, ...keep);
      savePlan();
      if (!keep.length && timer.itemId) { timer.itemId = null; saveTimer(); }
      render();
      lastRender = '';
    }

    $('planAdd').onclick = add;
    $('planNow').onclick = () => {
      for (const item of plan) delete item.at;
      savePlan();
      render();
      lastRender = '';
    };
    $('planClear').onclick = clear;
    // The list of modes changed: build the rows again so their mode menus are up to date.
    function rebuild() {
      for (const li of rowEls.values()) li.remove();
      rowEls.clear();
      render();
    }

    return { render, retire, rebuild };
  })();

  /* Schedule templates: save a plan you repeat often and load it again with one click. */
  const templates = (() => {
    const list = store.get('pomo.templates', []);
    const save = () => store.set('pomo.templates', list);
    const menu = $('tplMenu'), btn = $('tplBtn');
    const hhmm = ts => { const d = new Date(ts); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
    const begun = () => !!currentItem() && (started() || timer.phase === 'break');

    function describeTpl(t) {
      const min = t.items.reduce((sum, i, n) => {
        const p = presetById(i.preset);
        return sum + p.focus + (n < t.items.length - 1 ? p.break : 0);
      }, 0);
      const topics = t.items.map(i => i.topic).filter(Boolean);
      return `${t.items.length} ${t.items.length === 1 ? 'session' : 'sessions'} · ${fmtMinutes(min)}${topics.length ? ' · ' + topics.join(', ') : ''}`;
    }

    function render() {
      const ul = $('tplList');
      ul.innerHTML = '';
      for (const t of list) {
        const li = document.createElement('li');
        li.innerHTML = `<button class="load" role="menuitem"><strong></strong><small></small></button>
          <button class="icon-btn" title="Delete template" aria-label="Delete template">${X_ICON}</button>`;
        li.querySelector('strong').textContent = t.name;
        li.querySelector('small').textContent = describeTpl(t);
        li.querySelector('.load').onclick = () => load(t);
        li.querySelector('.icon-btn').onclick = () => remove(t);
        ul.append(li);
      }
      $('tplEmpty').hidden = list.length > 0;
      $('tplSave').disabled = plan.length === 0;
    }

    function open(show = menu.hidden) {
      menu.hidden = !show;
      btn.classList.toggle('active', show);
      btn.setAttribute('aria-expanded', String(show));
      if (show) render();
    }

    async function saveCurrent() {
      if (!plan.length) return;
      const name = await ui.prompt('Save as template', { text: 'Topics, presets, start times and music are saved.', value: list.length ? '' : 'My study day', placeholder: 'e.g. Exam prep' });
      if (!name) return;
      const items = plan.map(i => ({ preset: i.preset, topic: i.topic || '', ...(i.at ? { time: hhmm(i.at) } : {}), ...(i.music ? { music: i.music } : {}) }));
      const existing = list.find(t => t.name.toLowerCase() === name.trim().toLowerCase());
      if (existing) {
        if (!(await ui.confirm(`Replace “${existing.name}”?`, { text: 'A template with this name exists already.', ok: 'Replace' }))) return;
        existing.items = items;
      } else {
        list.push({ id: newId(), name: name.trim(), items });
      }
      save();
      render();
      toast(`Saved template “${name.trim()}”.`);
    }

    async function load(t) {
      const keep = begun() ? [plan[0]] : [];
      if (plan.length > keep.length && !(await ui.confirm(`Load “${t.name}”?`, { text: 'It replaces the sessions you have planned now.', ok: 'Load' }))) return;
      let skipped = 0;
      const items = t.items.map(i => {
        const item = { id: newId(), preset: i.preset, topic: i.topic || '', ...(i.music ? { music: i.music } : {}) };
        if (i.time) {
          // Start times are kept as clock times; one that has passed today is left out.
          const [h, m] = i.time.split(':').map(Number);
          const d = new Date();
          d.setHours(h, m, 0, 0);
          if (d.getTime() > Date.now()) item.at = d.getTime();
          else skipped++;
        }
        return item;
      });
      plan.splice(0, plan.length, ...keep, ...items);
      savePlan();
      // An idle timer takes over the first session of the template.
      if (!keep.length) { timer.itemId = timer.phase === 'focus' ? plan[0].id : null; saveTimer(); }
      lastRender = '';
      open(false);
      schedule.render();
      syncIntent();
      render();
      toast(`Loaded “${t.name}”${skipped ? ` — ${skipped} start ${skipped === 1 ? 'time has' : 'times have'} already passed today` : ''}.`);
    }

    async function remove(t) {
      if (!(await ui.confirm(`Delete “${t.name}”?`, { text: 'The template is removed for good.', ok: 'Delete', danger: true }))) return;
      list.splice(list.indexOf(t), 1);
      save();
      render();
    }

    btn.onclick = e => { e.stopPropagation(); open(); };
    $('tplSave').onclick = saveCurrent;
    document.addEventListener('pointerdown', e => {
      if (!menu.hidden && !menu.contains(e.target) && !btn.contains(e.target)) open(false);
    });
    return { close: () => open(false), isOpen: () => !menu.hidden };
  })();

  /* Weekly statistics: focus time per day, Monday to Sunday. */
  const weekStats = (() => {
    let offset = 0; // 0 = this week, -1 = last week, …
    const short = min => (min < 60 ? `${min}m` : `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, '0')}`);
    const dateLabel = d => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

    function weekStart() {
      const d = new Date();
      d.setHours(12, 0, 0, 0);
      d.setDate(d.getDate() - ((d.getDay() + 6) % 7) + offset * 7);
      return d;
    }

    function streak() {
      const d = new Date();
      if (!history[dayKey(d)]?.sessions) d.setDate(d.getDate() - 1);
      let n = 0;
      while (history[dayKey(d)]?.sessions) { n += 1; d.setDate(d.getDate() - 1); }
      return n;
    }

    function render() {
      if (panels.current() !== 'stats') return;
      const start = weekStart();
      const todayKey = today();
      const days = Array.from({ length: 7 }, (_, i) => {
        const date = new Date(start);
        date.setDate(start.getDate() + i);
        const key = dayKey(date);
        return { date, key, ...(history[key] || { sessions: 0, minutes: 0 }), today: key === todayKey, future: key > todayKey };
      });
      const total = days.reduce((a, d) => a + d.minutes, 0);
      const sessions = days.reduce((a, d) => a + d.sessions, 0);
      const elapsed = offset === 0 ? days.findIndex(d => d.today) + 1 : 7;
      const best = days.reduce((a, d) => (d.minutes > a.minutes ? d : a), days[0]);
      const max = Math.max(60, ...days.map(d => d.minutes));

      setText($('statsTitle'), offset === 0 ? 'This week' : offset === -1 ? 'Last week' : `${-offset} weeks ago`);
      setText($('statsRange'), `${dateLabel(days[0].date)} – ${dateLabel(days[6].date)}`);
      $('statsNext').disabled = offset >= 0;
      setText($('statsTotal'), fmtMinutes(total));
      setText($('statsSessions'), `${sessions} ${sessions === 1 ? 'session' : 'sessions'}`);

      const chart = $('statsChart');
      chart.setAttribute('aria-label', days.map(d => `${d.date.toLocaleDateString('en-GB', { weekday: 'long' })}: ${fmtMinutes(d.minutes)}`).join(', '));
      chart.querySelector('.bars').innerHTML = days.map(d => {
        const label = d.minutes && (d.today || d === best) ? `<span class="val">${short(d.minutes)}</span>` : '';
        const h = d.minutes ? Math.max(3, (d.minutes / max) * 100) : 0;
        const tip = `${d.date.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })} · ${fmtMinutes(d.minutes)} · ${d.sessions} ${d.sessions === 1 ? 'session' : 'sessions'}`;
        return `<div class="col${d.today ? ' today' : ''}${d.future ? ' future' : ''}" tabindex="0" data-tip="${tip}">
          <div class="bar" style="height:${h}%">${label}</div></div>`;
      }).join('');
      chart.querySelector('.days').innerHTML = days.map(d =>
        `<span class="${d.today ? 'today' : ''}">${d.date.toLocaleDateString('en-GB', { weekday: 'short' })}</span>`).join('');

      setText($('statsAvg'), fmtMinutes(Math.round(total / elapsed)));
      setText($('statsBest'), best.minutes ? best.date.toLocaleDateString('en-GB', { weekday: 'long' }) : '—');
      const st = streak();
      setText($('statsStreak'), `${st} ${st === 1 ? 'day' : 'days'}`);
    }

    // One tooltip for all bars: hover or keyboard focus.
    const chart = $('statsChart');
    const tip = chart.querySelector('.tip');
    const showTip = e => {
      const col = e.target.closest('.col');
      if (!col) return;
      tip.textContent = col.dataset.tip;
      tip.hidden = false;
      const c = chart.getBoundingClientRect(), r = col.getBoundingClientRect();
      const x = Math.min(Math.max(r.left + r.width / 2 - c.left, tip.offsetWidth / 2), c.width - tip.offsetWidth / 2);
      const bar = col.querySelector('.bar').getBoundingClientRect();
      tip.style.left = `${x}px`;
      tip.style.top = `${Math.min(bar.top, r.bottom - 2) - c.top - 22}px`;
    };
    chart.addEventListener('pointerover', showTip);
    chart.addEventListener('focusin', showTip);
    chart.addEventListener('pointerleave', () => { tip.hidden = true; });
    chart.addEventListener('focusout', () => { tip.hidden = true; });

    $('statsPrev').onclick = () => { offset -= 1; render(); };
    $('statsNext').onclick = () => { offset = Math.min(0, offset + 1); render(); };
    return { render, reset: () => { offset = 0; } };
  })();

  /* ---------- Settings drawer ---------- */
  function openDrawer(open) {
    document.body.classList.toggle('drawer-open', open);
    el.drawer.setAttribute('aria-hidden', String(!open));
    if (open) { wake(); refreshSpotifyUI(); }
    else ambient.stopPreview();
  }

  /* ---------- Background animations: a canvas behind everything, up to three effects at once ---------- */
  const bgFx = (() => {
    const MAX = 3;
    const TYPES = [
      ['aurora', 'Aurora'], ['stars', 'Starry sky'], ['rain', 'Rain'], ['snow', 'Snow'], ['bokeh', 'Bokeh lights'],
      ['fireflies', 'Fireflies'], ['waves', 'Waves'], ['constellations', 'Constellations'], ['ripples', 'Ripples'],
    ].map(([id, name]) => ({ id, name }));
    settings.bgAnims = (Array.isArray(settings.bgAnims) ? settings.bgAnims : [])
      .filter((id, i, all) => TYPES.some(t => t.id === id) && all.indexOf(id) === i).slice(0, MAX);

    const canvas = document.createElement('canvas');
    canvas.id = 'bgFx';
    canvas.setAttribute('aria-hidden', 'true');
    document.body.prepend(canvas);
    const ctx = canvas.getContext('2d');
    let W = 1, H = 1, dpr = 1, layers = [], raf = 0, last = 0, colours = null, coloursAt = 0;

    const rnd = (a, b) => a + Math.random() * (b - a);
    const TAU = Math.PI * 2;
    const area = () => Math.max(0.3, Math.min(2.2, (W * H) / (1920 * 1080)));
    const rgba = (c, a) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${Math.max(0, Math.min(1, a)).toFixed(3)})`;
    function toRgb(str) {
      str = (str || '').trim();
      if (str.startsWith('#')) {
        let h = str.slice(1);
        if (h.length < 6) h = [...h.slice(0, 3)].map(c => c + c).join('');
        const n = parseInt(h.slice(0, 6), 16);
        return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
      }
      const m = str.match(/[\d.]+/g);
      return m ? m.slice(0, 3).map(Number) : [255, 255, 255];
    }
    function hsl([r, g, b]) {
      r /= 255; g /= 255; b /= 255;
      const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, l = (max + min) / 2;
      let h = 0;
      if (d) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
      return [(h * 60 + 360) % 360, d ? d / (1 - Math.abs(2 * l - 1)) : 0, l];
    }
    function rgb(h, s, l) {
      const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = l - c / 2;
      const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
      return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
    }
    // Colours come from the page (theme, focus/break, album cover), so the effects always match.
    function readColours() {
      const cs = getComputedStyle(document.body);
      const [h, s] = hsl(toRgb(cs.getPropertyValue('--bg2')));
      const sat = Math.max(0.55, Math.min(0.85, s));
      return {
        text: toRgb(cs.getPropertyValue('--text')),
        vivid: [rgb(h, sat, 0.6), rgb((h + 40) % 360, sat, 0.58), rgb((h + 320) % 360, sat, 0.62)],
        warm: [255, 214, 120],
      };
    }

    /* Each effect: resize() when the window changes, draw(dt, t, k, C, a) every frame.
       k = strength (0.15–1), a = the layer's fade in/out. */
    const EFFECTS = {
      aurora() {
        const blobs = [0, 1, 2, 3].map(i => ({ ph: rnd(0, TAU), sx: rnd(0.05, 0.1), sy: rnd(0.04, 0.08), r: rnd(0.35, 0.55), c: i % 3 }));
        return {
          draw(dt, t, k, C, a) {
            ctx.globalCompositeOperation = 'lighter';
            for (const b of blobs) {
              const x = W * (0.5 + 0.45 * Math.sin(t * b.sx + b.ph)), y = H * (0.45 + 0.38 * Math.cos(t * b.sy + b.ph * 1.3));
              const r = Math.max(W, H) * b.r;
              const g = ctx.createRadialGradient(x, y, 0, x, y, r);
              g.addColorStop(0, rgba(C.vivid[b.c], 0.26 * k * a));
              g.addColorStop(1, rgba(C.vivid[b.c], 0));
              ctx.fillStyle = g;
              ctx.fillRect(0, 0, W, H);
            }
          },
        };
      },
      stars() {
        let list = [], shoot = null, wait = rnd(3, 8);
        return {
          resize() { list = Array.from({ length: Math.round(240 * area()) }, () => ({ x: rnd(0, W), y: rnd(0, H), r: rnd(0.4, 1.5), tw: rnd(0.4, 1.6), ph: rnd(0, TAU) })); },
          draw(dt, t, k, C, a) {
            const n = Math.round(list.length * (0.35 + 0.65 * k));
            ctx.fillStyle = rgba(C.text, 1);
            for (let i = 0; i < n; i++) {
              const s = list[i];
              s.x -= dt * 2.5 * s.r;
              if (s.x < -2) s.x = W + 2;
              ctx.globalAlpha = a * (0.25 + 0.6 * (0.5 + 0.5 * Math.sin(t * s.tw + s.ph)));
              ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, TAU); ctx.fill();
            }
            ctx.globalAlpha = 1;
            wait -= dt;
            if (!shoot && wait <= 0) {
              const dir = Math.random() < 0.5 ? -1 : 1;
              shoot = { x: rnd(0.15, 0.85) * W, y: rnd(0, 0.35) * H, vx: rnd(500, 800) * dir, vy: rnd(160, 300), life: 0 };
              wait = rnd(5, 14) / (0.4 + k);
            }
            if (shoot) {
              const s = shoot, fade = Math.sin(Math.PI * Math.min(1, s.life / 0.9));
              const g = ctx.createLinearGradient(s.x, s.y, s.x - s.vx * 0.14, s.y - s.vy * 0.14);
              g.addColorStop(0, rgba(C.text, 0.9 * a * fade)); g.addColorStop(1, rgba(C.text, 0));
              ctx.strokeStyle = g; ctx.lineWidth = 1.6; ctx.lineCap = 'round';
              ctx.beginPath(); ctx.moveTo(s.x, s.y); ctx.lineTo(s.x - s.vx * 0.14, s.y - s.vy * 0.14); ctx.stroke();
              s.x += s.vx * dt; s.y += s.vy * dt; s.life += dt;
              if (s.life > 0.9) shoot = null;
            }
          },
        };
      },
      rain() {
        let drops = [];
        const wind = 0.16;
        const drop = top => ({ x: rnd(-0.1, 1.1) * W, y: top ? rnd(-H * 0.2, 0) : rnd(0, H), len: rnd(10, 24), v: rnd(650, 950) });
        return {
          resize() { drops = Array.from({ length: Math.round(300 * area()) }, () => drop(false)); },
          draw(dt, t, k, C, a) {
            const n = Math.round(drops.length * (0.25 + 0.75 * k));
            ctx.strokeStyle = rgba(C.text, (0.16 + 0.14 * k) * a); ctx.lineWidth = 1; ctx.lineCap = 'round';
            ctx.beginPath();
            for (let i = 0; i < n; i++) {
              const d = drops[i];
              d.y += d.v * dt; d.x -= wind * d.v * dt;
              if (d.y > H + d.len) Object.assign(d, drop(true));
              ctx.moveTo(d.x, d.y); ctx.lineTo(d.x + wind * d.len, d.y - d.len);
            }
            ctx.stroke();
          },
        };
      },
      snow() {
        let flakes = [];
        const flake = top => ({ x: rnd(0, W), y: top ? -5 : rnd(0, H), r: rnd(0.8, 2.8), v: rnd(18, 55), sw: rnd(0.3, 1), ph: rnd(0, TAU) });
        return {
          resize() { flakes = Array.from({ length: Math.round(170 * area()) }, () => flake(false)); },
          draw(dt, t, k, C, a) {
            const n = Math.round(flakes.length * (0.3 + 0.7 * k));
            ctx.fillStyle = rgba(C.text, 0.6 * a);
            ctx.beginPath();
            for (let i = 0; i < n; i++) {
              const f = flakes[i];
              f.y += f.v * dt * (0.6 + f.r / 4);
              f.x += Math.sin(t * f.sw + f.ph) * 14 * dt;
              if (f.y > H + 5) Object.assign(f, flake(true));
              if (f.x < -5) f.x = W + 5; else if (f.x > W + 5) f.x = -5;
              ctx.moveTo(f.x + f.r, f.y); ctx.arc(f.x, f.y, f.r, 0, TAU);
            }
            ctx.fill();
          },
        };
      },
      bokeh() {
        let lights = [];
        const light = bottom => ({ x: rnd(0, W), y: bottom ? H + 90 : rnd(0, H), r: rnd(24, 90), v: rnd(5, 16), c: Math.floor(rnd(0, 3)), ph: rnd(0, TAU), o: rnd(0.5, 1) });
        return {
          resize() { lights = Array.from({ length: Math.round(22 * area()) }, () => light(false)); },
          draw(dt, t, k, C, a) {
            const n = Math.round(lights.length * (0.4 + 0.6 * k));
            for (let i = 0; i < n; i++) {
              const l = lights[i];
              l.y -= l.v * dt; l.x += Math.sin(t * 0.2 + l.ph) * 6 * dt;
              if (l.y < -l.r) Object.assign(l, light(true));
              const alpha = (0.07 + 0.08 * k) * l.o * a * (0.75 + 0.25 * Math.sin(t * 0.5 + l.ph));
              const g = ctx.createRadialGradient(l.x, l.y, 0, l.x, l.y, l.r);
              g.addColorStop(0, rgba(C.vivid[l.c], alpha)); g.addColorStop(0.75, rgba(C.vivid[l.c], alpha * 0.8)); g.addColorStop(1, rgba(C.vivid[l.c], 0));
              ctx.fillStyle = g;
              ctx.beginPath(); ctx.arc(l.x, l.y, l.r, 0, TAU); ctx.fill();
            }
          },
        };
      },
      fireflies() {
        let flies = [];
        return {
          resize() { flies = Array.from({ length: Math.round(45 * area()) }, () => ({ x: rnd(0, W), y: rnd(0.2, 1) * H, vx: rnd(-10, 10), vy: rnd(-10, 10), ph: rnd(0, TAU), sp: rnd(0.6, 1.4) })); },
          draw(dt, t, k, C, a) {
            const n = Math.round(flies.length * (0.3 + 0.7 * k));
            for (let i = 0; i < n; i++) {
              const f = flies[i];
              f.vx = Math.max(-22, Math.min(22, f.vx + rnd(-30, 30) * dt));
              f.vy = Math.max(-22, Math.min(22, f.vy + rnd(-30, 30) * dt));
              f.x += f.vx * dt; f.y += f.vy * dt;
              if (f.x < -10) f.x = W + 10; else if (f.x > W + 10) f.x = -10;
              if (f.y < -10) f.y = H + 10; else if (f.y > H + 10) f.y = -10;
              const glow = Math.max(0, Math.sin(t * f.sp + f.ph)) ** 2 * a;
              if (glow < 0.02) continue;
              const g = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, 12);
              g.addColorStop(0, rgba(C.warm, 0.75 * glow)); g.addColorStop(1, rgba(C.warm, 0));
              ctx.fillStyle = g;
              ctx.beginPath(); ctx.arc(f.x, f.y, 12, 0, TAU); ctx.fill();
            }
          },
        };
      },
      waves() {
        return {
          draw(dt, t, k, C, a) {
            for (let i = 0; i < 3; i++) {
              const y0 = H * (0.7 + i * 0.08), amp = 16 + i * 9, f = TAU / (W * (0.55 + 0.2 * i)), sp = 0.22 + 0.08 * i;
              ctx.fillStyle = rgba(C.vivid[i], (0.05 + 0.06 * k) * a);
              ctx.beginPath(); ctx.moveTo(0, H);
              for (let x = 0; x <= W + 16; x += 16) {
                ctx.lineTo(x, y0 + Math.sin(x * f + t * sp + i * 2) * amp + Math.sin(x * f * 2.3 - t * sp * 0.7) * amp * 0.35);
              }
              ctx.lineTo(W, H); ctx.closePath(); ctx.fill();
            }
          },
        };
      },
      constellations() {
        let nodes = [];
        const reach = 150;
        return {
          resize() { nodes = Array.from({ length: Math.min(90, Math.round(55 * area())) }, () => ({ x: rnd(0, W), y: rnd(0, H), vx: rnd(-12, 12), vy: rnd(-12, 12) })); },
          draw(dt, t, k, C, a) {
            const n = Math.round(nodes.length * (0.4 + 0.6 * k));
            for (let i = 0; i < n; i++) {
              const p = nodes[i];
              p.x += p.vx * dt; p.y += p.vy * dt;
              if (p.x < 0 || p.x > W) p.vx *= -1;
              if (p.y < 0 || p.y > H) p.vy *= -1;
            }
            ctx.lineWidth = 1;
            for (let i = 0; i < n; i++) {
              for (let j = i + 1; j < n; j++) {
                const dx = nodes[i].x - nodes[j].x, dy = nodes[i].y - nodes[j].y, d = Math.hypot(dx, dy);
                if (d > reach) continue;
                ctx.strokeStyle = rgba(C.text, (1 - d / reach) * 0.22 * a);
                ctx.beginPath(); ctx.moveTo(nodes[i].x, nodes[i].y); ctx.lineTo(nodes[j].x, nodes[j].y); ctx.stroke();
              }
            }
            ctx.fillStyle = rgba(C.text, 0.5 * a);
            ctx.beginPath();
            for (let i = 0; i < n; i++) { ctx.moveTo(nodes[i].x + 1.6, nodes[i].y); ctx.arc(nodes[i].x, nodes[i].y, 1.6, 0, TAU); }
            ctx.fill();
          },
        };
      },
      ripples() {
        let rings = [], wait = 0.3;
        return {
          draw(dt, t, k, C, a) {
            wait -= dt;
            if (wait <= 0) {
              rings.push({ x: rnd(0.05, 0.95) * W, y: rnd(0.05, 0.95) * H, r: 0, max: rnd(140, 280), c: Math.floor(rnd(0, 3)) });
              wait = rnd(1.4, 3.2) / (0.4 + k);
            }
            ctx.lineWidth = 1.5;
            for (const ring of rings) {
              ring.r += 34 * dt;
              const life = 1 - ring.r / ring.max;
              for (const [f, o] of [[1, 1], [0.62, 0.6]]) {
                ctx.strokeStyle = rgba(C.vivid[ring.c], life * 0.35 * o * a);
                ctx.beginPath(); ctx.arc(ring.x, ring.y, ring.r * f, 0, TAU); ctx.stroke();
              }
            }
            rings = rings.filter(r => r.r < r.max);
          },
        };
      },
    };

    function resize() {
      dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      W = innerWidth; H = innerHeight;
      canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
      for (const l of layers) l.fx.resize?.();
    }

    function frame(now) {
      raf = requestAnimationFrame(frame);
      if (now - last < 30) return; // about 30 frames a second is plenty and easy on the computer
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      if (!colours || now - coloursAt > 400) { colours = readColours(); coloursAt = now; }
      const k = 0.15 + 0.85 * (settings.bgAnimStrength / 100);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      for (const l of layers) {
        l.alpha = Math.max(0, Math.min(1, l.alpha + (l.target ? 1 : -1) * dt / 1.2)); // soft fade in/out
        ctx.save();
        l.fx.draw(dt, now / 1000, k, colours, l.alpha);
        ctx.restore();
      }
      layers = layers.filter(l => l.target || l.alpha > 0);
      if (!layers.length) stop();
    }
    function stop() {
      cancelAnimationFrame(raf);
      raf = 0;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      canvas.hidden = true;
    }

    function sync() {
      for (const l of layers) l.target = settings.bgAnims.includes(l.id) ? 1 : 0;
      for (const id of settings.bgAnims) {
        const l = layers.find(x => x.id === id);
        if (l) continue;
        const fx = EFFECTS[id]();
        layers.push({ id, fx, alpha: 0, target: 1 });
        fx.resize?.();
      }
      if (layers.length && !raf) {
        canvas.hidden = false;
        last = performance.now();
        raf = requestAnimationFrame(frame);
      }
    }

    addEventListener('resize', resize);
    resize();
    canvas.hidden = true;
    sync();
    return { types: TYPES, max: MAX, sync, active: () => layers.filter(l => l.target).map(l => l.id) };
  })();

  function bindToggle(id, key, onChange) {
    const input = $(id);
    input.checked = !!settings[key];
    input.addEventListener('change', async () => {
      settings[key] = input.checked;
      if (onChange) await onChange(input);
      saveSettings();
    });
  }

  bindToggle('optAutoBreak', 'autoBreak');
  bindToggle('optAutoFocus', 'autoFocus');
  bindToggle('optAutoPlan', 'autoStartPlan', () => { lastRender = ''; render(); schedule.render(); });
  bindToggle('optSound', 'sound', i => { if (i.checked) chime('focus'); });
  bindToggle('optNotify', 'notify', async input => {
    if (!input.checked) return;
    if (!('Notification' in window)) { input.checked = settings.notify = false; return toast('Notifications are not supported in this browser.'); }
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') { input.checked = settings.notify = false; toast('Notifications are blocked for this site.'); }
  });
  bindToggle('optWake', 'wake', () => updateWakeLock());
  bindToggle('optAutoHide', 'autoHide');
  bindToggle('optCollapsePanels', 'collapsePanels', () => applyPanelPrefs());
  bindToggle('optHidePlayer', 'hidePlayer', () => applyPanelPrefs());
  function applyPanelPrefs() {
    document.body.classList.toggle('collapse-panels', !!settings.collapsePanels);
    document.body.classList.toggle('hide-player', !!settings.hidePlayer);
  }
  bindToggle('optMusic', 'music');
  bindToggle('optPauseMusic', 'pauseMusic');
  bindToggle('optFade', 'fade');
  bindToggle('optLongBreak', 'longBreak', () => { lastRender = ''; render(); });

  const longEvery = $('longEvery');
  for (let n = 2; n <= 8; n++) longEvery.append(new Option(`${n} sessions`, n));
  ui.enhance(longEvery);
  longEvery.value = settings.longEvery;
  longEvery.onchange = () => { settings.longEvery = Number(longEvery.value); saveSettings(); render(); };

  document.querySelectorAll('#themeSeg button').forEach(b => b.addEventListener('click', () => {
    settings.theme = b.dataset.value; saveSettings(); applyTheme();
  }));

  // Background animations: "+ Animation" adds one (up to three), × removes it, a click on the name swaps it.
  {
    const chips = $('animChips'), add = $('animAdd');
    const nameOf = id => bgFx.types.find(t => t.id === id)?.name || id;
    const X = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7L7 17"/></svg>';
    const change = () => { saveSettings(); renderAnims(); bgFx.sync(); };
    function renderAnims() {
      chips.innerHTML = '';
      settings.bgAnims.forEach((id, i) => {
        const chip = document.createElement('span');
        chip.className = 'anim-chip';
        chip.innerHTML = `<button type="button" class="anim-name" title="Swap for another animation"><i class="anim-dot" data-anim="${id}"></i><span></span></button>` +
          `<button type="button" class="anim-remove" aria-label="Remove ${nameOf(id)}" title="Remove">${X}</button>`;
        chip.querySelector('.anim-name span').textContent = nameOf(id);
        const nameBtn = chip.querySelector('.anim-name');
        nameBtn.onclick = () => ui.pick(nameBtn,
          bgFx.types.map(t => ({ value: t.id, label: t.name, selected: t.id === id, disabled: t.id !== id && settings.bgAnims.includes(t.id) })),
          v => { settings.bgAnims[i] = v; change(); });
        chip.querySelector('.anim-remove').onclick = () => { settings.bgAnims.splice(i, 1); change(); };
        chips.append(chip);
      });
      const full = settings.bgAnims.length >= bgFx.max;
      add.disabled = full;
      add.title = full ? 'Up to three animations at once' : 'Add a background animation';
      $('animStrengthRow').hidden = !settings.bgAnims.length;
      $('animHint').textContent = full ? 'Three at once is the maximum.' : (settings.bgAnims.length ? 'Combine up to three.' : 'Soft moving backgrounds — combine up to three.');
    }
    add.onclick = () => ui.pick(add,
      bgFx.types.map(t => ({ value: t.id, label: t.name, disabled: settings.bgAnims.includes(t.id) })),
      v => { if (settings.bgAnims.length < bgFx.max && !settings.bgAnims.includes(v)) { settings.bgAnims.push(v); change(); } });
    const strength = $('animStrength');
    strength.value = settings.bgAnimStrength;
    strength.addEventListener('input', () => { settings.bgAnimStrength = Number(strength.value); saveSettings(); });
    renderAnims();
  }

  // Now playing: simple line or the card with cover, controls and queue
  function renderNpStyle() {
    document.querySelectorAll('#npStyleSeg button').forEach(b => b.classList.toggle('active', b.dataset.value === settings.npStyle));
  }
  document.querySelectorAll('#npStyleSeg button').forEach(b => b.addEventListener('click', () => {
    settings.npStyle = b.dataset.value;
    saveSettings();
    renderNpStyle();
    showTrack(lastState);
    if (Spotify.isConnected()) music.poll();
  }));
  renderNpStyle();
  bindToggle('optCoverTint', 'coverTint', input => {
    showTrack(lastState);
    if (input.checked && !lastState?.item) toast('The colour shows up while Spotify plays something.');
  });

  // Separate volume for focus and breaks
  {
    const pv = settings.phaseVolume;
    const box = $('phaseVolumeBox');
    $('optPhaseVolume').checked = pv.on;
    box.hidden = !pv.on;
    $('optPhaseVolume').addEventListener('change', e => {
      pv.on = e.target.checked;
      box.hidden = !pv.on;
      saveSettings();
      if (pv.on) music.volumeChanged(timer.phase === 'focus' ? 'focus' : 'break');
    });
    for (const phase of ['focus', 'break']) {
      const input = $(phase === 'focus' ? 'volFocus' : 'volBreak');
      const out = $(phase === 'focus' ? 'volFocusOut' : 'volBreakOut');
      let wait = null;
      input.value = pv[phase];
      out.textContent = `${pv[phase]} %`;
      input.addEventListener('input', () => {
        pv[phase] = Number(input.value);
        out.textContent = `${pv[phase]} %`;
        saveSettings();
        clearTimeout(wait);
        wait = setTimeout(() => music.volumeChanged(phase), 350);
      });
    }
  }

  // Music per planned session
  bindToggle('optSessionMusic', 'sessionMusic', input => {
    $('sessionMusicHint').hidden = !input.checked;
    schedule.render();
    if (input.checked && panels.current() !== 'plan') toast('Pick the music for each session in the schedule (calendar icon).', 5000);
  });
  $('sessionMusicHint').hidden = !settings.sessionMusic;

  function renderOrderSegs() {
    document.querySelectorAll('[data-order]').forEach(seg => {
      seg.querySelectorAll('button').forEach(b => b.classList.toggle('active', b.dataset.value === settings.order[seg.dataset.order]));
    });
  }
  document.querySelectorAll('[data-order] button').forEach(b => b.addEventListener('click', () => {
    settings.order[b.parentElement.dataset.order] = b.dataset.value;
    saveSettings();
    renderOrderSegs();
  }));

  // Spotify setup
  Spotify.setClientId(settings.clientId);
  $('redirectUri').textContent = Spotify.redirectUri();
  $('copyRedirect').onclick = () => navigator.clipboard?.writeText(Spotify.redirectUri()).then(() => toast('Redirect URI copied.'));
  $('clientIdInput').value = settings.clientId;
  $('saveClientId').onclick = () => {
    const id = $('clientIdInput').value.trim();
    if (!/^[0-9a-f]{32}$/i.test(id)) return toast('That does not look like a Spotify Client ID (32 characters).');
    settings.clientId = id; saveSettings(); Spotify.setClientId(id); refreshSpotifyUI();
  };
  $('changeClientId').onclick = () => { settings.clientId = ''; saveSettings(); refreshSpotifyUI(); };
  $('connectBtn').onclick = () => Spotify.login().catch(e => toast(e.message));
  $('disconnectBtn').onclick = () => {
    Spotify.logout(); music.forget(); showTrack(null); loadedLists = false; refreshSpotifyUI();
  };
  $('refreshDevices').onclick = () => loadDevices(true);
  $('testFocus').onclick = () => music.test('focus');
  $('testBreak').onclick = () => music.test('break');
  $('resetPositions').onclick = () => {
    Object.keys(positions).forEach(k => delete positions[k]); savePositions(); toast('Saved positions cleared.');
  };

  let loadedLists = false;
  let myPlaylists = [];
  async function refreshSpotifyUI() {
    const connected = Spotify.isConnected();
    $('spSetup').hidden = !!settings.clientId;
    $('spConnect').hidden = !settings.clientId || connected;
    $('spConnected').hidden = !settings.clientId || !connected;
    if (!settings.clientId || !connected) return;
    renderOrderSegs();
    renderChoices();
    if (loadedLists) return;
    loadedLists = true;
    try {
      const [me, lists] = await Promise.all([Spotify.me(), Spotify.playlists(), loadDevices()]);
      $('spUser').textContent = me?.display_name || me?.id || 'Spotify user';
      myPlaylists = lists;
    } catch (err) {
      loadedLists = false;
      toast(err.message || 'Could not load your Spotify data.');
    }
  }

  const NOTE_ICON = '<svg viewBox="0 0 24 24"><path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/></svg>';
  const cover = url => url ? `<img class="cover" src="${esc(url)}" alt="" loading="lazy">` : `<span class="cover">${NOTE_ICON}</span>`;
  function describe(p) {
    const kind = p.type === 'album' ? 'Album' : 'Playlist';
    return [kind, p.owner, p.total ? `${p.total} tracks` : ''].filter(Boolean).join(' · ');
  }

  function renderChoices() {
    for (const phase of ['focus', 'break']) {
      const p = settings.playlists[phase];
      $(`${phase}Choice`).innerHTML = p
        ? `${cover(p.image)}<span class="choice-text"><strong>${esc(p.name)}</strong><small>${esc(describe(p))}</small></span><span class="choice-change">Change</span>`
        : `${cover('')}<span class="choice-text"><strong>No music</strong><small>Tap to choose a playlist</small></span><span class="choice-change">Choose</span>`;
    }
  }

  /* Picker: own playlists, Spotify search, pasted links, or whatever is playing right now. */
  const picker = (() => {
    let phase = 'focus';
    let target = null; // a planned session: { title, current, onChoose }
    let searchTimer = null;
    let searchId = 0;
    const input = $('pickerInput');
    const list = $('pickerList');
    const label = $('pickerLabel');

    function open(which, opts = null) {
      phase = which;
      target = opts;
      $('pickerTitle').textContent = opts?.title || (which === 'focus' ? 'Focus music' : 'Break music');
      if (!loadedLists && Spotify.isConnected()) refreshSpotifyUI().then(() => { if (isOpen() && !input.value.trim()) showMine(); });
      input.value = '';
      $('picker').hidden = false;
      showMine();
      setTimeout(() => input.focus(), 30);
    }
    function close() { $('picker').hidden = true; }
    const isOpen = () => !$('picker').hidden;

    function show(title, items, emptyText) {
      label.textContent = title;
      list.innerHTML = '';
      const current = target ? target.current : settings.playlists[phase];
      if (!items.length) {
        list.innerHTML = `<li class="picker-empty">${esc(emptyText)}</li>`;
        return;
      }
      for (const p of items) {
        const li = document.createElement('li');
        const b = document.createElement('button');
        if (p && current && p.id === current.id) b.className = 'selected';
        b.innerHTML = p
          ? `${cover(p.image)}<span class="item-text"><strong>${esc(p.name)}</strong><small>${esc(describe(p))}</small></span>`
          : target
            ? `${cover('')}<span class="item-text"><strong>Standard focus music</strong><small>${esc(settings.playlists.focus?.name || 'None picked yet')}</small></span>`
            : `${cover('')}<span class="item-text"><strong>No music</strong><small>Silence during this phase</small></span>`;
        b.onclick = () => choose(p);
        li.appendChild(b);
        list.appendChild(li);
      }
    }

    function showMine() {
      show('Your playlists', [null, ...myPlaylists], loadedLists ? 'No playlists yet.' : 'Loading…');
    }

    function choose(p) {
      if (target) {
        const t = target;
        close();
        t.onChoose(p ? { ...p } : null);
        return;
      }
      settings.playlists[phase] = p ? { ...p } : null;
      saveSettings();
      renderChoices();
      close();
      if (p) toast(`${phase === 'focus' ? 'Focus' : 'Break'} music: ${p.name}`);
    }

    async function onInput() {
      clearTimeout(searchTimer);
      const q = input.value.trim();
      const id = ++searchId;
      if (!q) return showMine();
      const link = Spotify.parseLink(q);
      if (link) {
        show('Link', [], 'Looking up…');
        const item = await Spotify.lookup(link.type, link.id);
        if (id === searchId) show('Link', [item], '');
        return;
      }
      if (/spotify\.(com|link)|spotify:/.test(q)) {
        return show('Link', [], 'Use a playlist or album link (Share → Copy link to playlist).');
      }
      const mine = myPlaylists.filter(p => p.name.toLowerCase().includes(q.toLowerCase()));
      show('Results', mine, 'Searching…');
      searchTimer = setTimeout(async () => {
        try {
          const found = await Spotify.search(q);
          if (id !== searchId) return;
          const seen = new Set(mine.map(p => p.id));
          show('Results', [...mine, ...found.filter(p => !seen.has(p.id))], 'Nothing found.');
        } catch (err) {
          if (id === searchId) show('Results', mine, err.message || 'Search failed.');
        }
      }, 350);
    }

    async function useCurrent() {
      try {
        const st = await Spotify.state();
        const ctx = st?.context;
        const link = ctx && Spotify.parseLink(ctx.uri);
        if (!link) {
          return toast(st?.item ? 'The current track is not playing from a playlist or album.' : 'Nothing is playing on Spotify right now.');
        }
        choose(await Spotify.lookup(link.type, link.id));
      } catch (err) {
        toast(err.message || 'Could not read what is playing.');
      }
    }

    input.addEventListener('input', onInput);
    $('pickerClose').onclick = close;
    $('picker').addEventListener('click', e => { if (e.target.id === 'picker') close(); });
    $('pickerCurrent').onclick = useCurrent;
    document.querySelectorAll('[data-pick]').forEach(b => b.addEventListener('click', () => open(b.dataset.pick)));
    return { open, close, isOpen };
  })();

  ui.enhance($('deviceSelect'));
  async function loadDevices(announce) {
    const select = $('deviceSelect');
    try {
      const devices = await Spotify.devices();
      select.innerHTML = '';
      select.append(new Option('Currently active device', ''));
      for (const d of devices) select.append(new Option(`${d.name} · ${d.type}${d.is_active ? ' (active)' : ''}`, d.id));
      if (settings.deviceId && !devices.some(d => d.id === settings.deviceId)) {
        select.append(new Option(`${settings.deviceName || 'Saved device'} (offline)`, settings.deviceId));
      }
      select.value = settings.deviceId;
      select.onchange = () => {
        settings.deviceId = select.value;
        settings.deviceName = devices.find(d => d.id === select.value)?.name || '';
        saveSettings();
      };
      if (announce) toast(devices.length ? `Found ${devices.length} device${devices.length > 1 ? 's' : ''}.` : 'No devices found — open Spotify on your phone.');
    } catch (err) {
      if (announce) toast(err.message);
      throw err;
    }
  }

  /* ---------- Wiring ---------- */
  el.start.onclick = () => (timer.running ? pause() : start());
  el.reset.onclick = reset;
  el.skip.onclick = () => advance();
  el.extend.onclick = () => extend();
  $('planBtn').onclick = () => panels.toggle('plan');
  $('statsBtn').onclick = () => { weekStats.reset(); panels.toggle('stats'); };
  document.querySelectorAll('[data-close-panel]').forEach(b => { b.onclick = () => panels.close(); });
  $('themeBtn').onclick = cycleTheme;
  $('settingsBtn').onclick = () => openDrawer(true);
  $('closeDrawer').onclick = () => openDrawer(false);
  el.scrim.onclick = () => openDrawer(false);
  $('fullscreenBtn').onclick = toggleFullscreen;

  el.intent.addEventListener('input', () => { setIntent(el.intent.value); schedule.render(); });
  el.intent.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === 'Escape') el.intent.blur(); });

  function toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen?.().catch(() => {});
  }

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && customBar.isOpen()) return customBar.open(false);
    if (e.key === 'Escape' && picker.isOpen()) return picker.close();
    if (e.key === 'Escape' && templates.isOpen()) return templates.close();
    if (e.key === 'Escape' && document.body.classList.contains('drawer-open')) return openDrawer(false);
    const t = e.target;
    if (e.key === 'Escape' && panels.current()) {
      if (t.matches('input, select')) t.blur();
      else panels.close();
      return;
    }
    if (t.matches('input, select, textarea') || e.metaKey || e.ctrlKey || e.altKey) return;
    switch (e.key.toLowerCase()) {
      case ' ': e.preventDefault(); timer.running ? pause() : start(); break;
      case 'r': reset(); break;
      case 's': advance(); break;
      case 'e': extend(); break;
      case 't': cycleTheme(); break;
      case 'f': toggleFullscreen(); break;
      case 'm': mini.toggle(); break;
      case 'n': if (Spotify.isConnected()) music.skip(1); break;
      case 'p': panels.toggle('plan'); break;
      case 'w': panels.toggle('stats'); break;
      case '1': case '2': case '3': case '4': case '5': case '6': case '7': case '8': case '9': {
        const m = modes()[Number(e.key) - 1];
        if (m) setMode(m.id);
        break;
      }
    }
  });

  /* ---------- Ambient sound: rain, waves, noise … generated with Web Audio (no files, works offline) ---------- */
  const ambient = (() => {
    const SOUNDS = { off: 'Off', rain: 'Rain', ocean: 'Ocean waves', fire: 'Fireplace', brown: 'Brown noise', pink: 'Pink noise', white: 'White noise' };
    const buffers = {};
    let master = null, current = null, stopTimer = null, preview = false;

    const context = () => (audioCtx = audioCtx || new AudioContext());

    /** A few seconds of noise whose end blends into its start, so it loops without a click. */
    function noise(kind, seconds = 8) {
      const key = `${kind}:${seconds}`;
      if (buffers[key]) return buffers[key];
      const ctx = context(), rate = ctx.sampleRate, n = Math.floor(seconds * rate), fade = Math.floor(rate * 0.5);
      const raw = new Float32Array(n + fade);
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, last = 0;
      for (let i = 0; i < raw.length; i++) {
        const w = Math.random() * 2 - 1;
        if (kind === 'white') raw[i] = w * 0.35;
        else if (kind === 'brown') { last = (last + 0.02 * w) / 1.02; raw[i] = last * 3.2; }
        else { // pink (Paul Kellet's filter)
          b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759; b2 = 0.969 * b2 + w * 0.153852;
          b3 = 0.8665 * b3 + w * 0.3104856; b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898;
          raw[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.1; b6 = w * 0.115926;
        }
      }
      for (let i = 0; i < fade; i++) raw[i] = raw[i] * (i / fade) + raw[n + i] * (1 - i / fade);
      const buf = ctx.createBuffer(1, n, rate);
      buf.copyToChannel(raw.subarray(0, n), 0);
      return (buffers[key] = buf);
    }

    /** Short decaying bursts at random moments: rain drops or crackling wood. */
    function bursts(key, { perSecond, minMs, maxMs, minAmp, maxAmp, seconds = 8 }) {
      if (buffers[key]) return buffers[key];
      const ctx = context(), rate = ctx.sampleRate, n = Math.floor(seconds * rate);
      const data = new Float32Array(n);
      const count = Math.floor(perSecond * seconds);
      for (let d = 0; d < count; d++) {
        const start = Math.floor(Math.random() * n);
        const len = Math.floor(rate * (minMs + Math.random() * (maxMs - minMs)) / 1000);
        const amp = minAmp + Math.random() ** 3 * (maxAmp - minAmp);
        for (let k = 0; k < len; k++) data[(start + k) % n] += amp * (Math.random() * 2 - 1) * Math.exp(-6 * k / len);
      }
      const buf = ctx.createBuffer(1, n, rate);
      buf.copyToChannel(data, 0);
      return (buffers[key] = buf);
    }

    function build(id) {
      const ctx = context();
      const out = ctx.createGain();
      const nodes = [];
      const loop = (buffer, ...chain) => {
        const src = ctx.createBufferSource();
        src.buffer = buffer;
        src.loop = true;
        src.loopEnd = buffer.duration;
        src.start(ctx.currentTime, Math.random() * buffer.duration);
        let node = src;
        for (const next of chain) { node.connect(next); node = next; }
        node.connect(out);
        nodes.push(src);
        return src;
      };
      const filter = (type, freq, q = 0.7) => { const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q; return f; };
      const gain = v => { const g = ctx.createGain(); g.gain.value = v; return g; };
      const lfo = (hz, depth, param) => {
        const o = ctx.createOscillator(); o.frequency.value = hz;
        const g = gain(depth); o.connect(g).connect(param); o.start(); nodes.push(o);
      };
      if (id === 'rain') {
        loop(noise('pink'), filter('highpass', 400), filter('lowpass', 6500), gain(0.55));
        loop(bursts('drops', { perSecond: 380, minMs: 3, maxMs: 14, minAmp: 0.02, maxAmp: 0.32 }), filter('bandpass', 2600, 0.6), gain(0.6));
        loop(noise('brown', 9), filter('lowpass', 250), gain(0.35));
      } else if (id === 'ocean') {
        const lp = filter('lowpass', 500);
        const swell = gain(0.45);
        loop(noise('brown', 10), lp, swell);
        lfo(1 / 9, 380, lp.frequency);
        lfo(1 / 9, 0.35, swell.gain);
        const foamLevel = gain(0.08);
        loop(noise('pink', 7), filter('highpass', 1200), foamLevel);
        lfo(1 / 9, 0.07, foamLevel.gain);
      } else if (id === 'fire') {
        loop(noise('brown', 9), filter('lowpass', 380), gain(0.75));
        loop(bursts('crackle', { perSecond: 14, minMs: 1, maxMs: 6, minAmp: 0.1, maxAmp: 0.9 }), filter('highpass', 1400), gain(0.5));
        loop(bursts('pops', { perSecond: 2.5, minMs: 8, maxMs: 30, minAmp: 0.2, maxAmp: 0.8, seconds: 11 }), filter('bandpass', 900, 0.8), gain(0.35));
      } else {
        loop(noise(id), gain(id === 'white' ? 0.5 : 0.8));
      }
      return { id, out, stop: () => nodes.forEach(n => { try { n.stop(); } catch {} }) };
    }

    const level = () => ((settings.ambientVolume / 100) ** 1.6) * 0.9;

    function play(id) {
      const ctx = context();
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      clearTimeout(stopTimer);
      if (!master) { master = ctx.createGain(); master.gain.value = 0; master.connect(ctx.destination); }
      if (current && current.id !== id) { current.stop(); current.out.disconnect(); current = null; }
      if (!current) { current = build(id); current.out.connect(master); }
      master.gain.cancelScheduledValues(ctx.currentTime);
      master.gain.setTargetAtTime(level(), ctx.currentTime, 0.6); // ~2 s fade in
    }

    function stop() {
      if (!current || !master) return;
      const ctx = context();
      master.gain.cancelScheduledValues(ctx.currentTime);
      master.gain.setTargetAtTime(0, ctx.currentTime, 0.4);
      clearTimeout(stopTimer);
      stopTimer = setTimeout(() => {
        if (!current) return;
        current.stop(); current.out.disconnect(); current = null;
      }, 2500);
    }

    /** Plays while the timer runs in a phase that should have sound. */
    function sync() {
      if (timer.running) preview = false; // from now on the sound follows the timer
      const id = settings.ambient;
      const phaseOk = timer.phase === 'focus' || settings.ambientBreaks;
      const want = id && id !== 'off' && (preview || (timer.running && phaseOk));
      try { want ? play(id) : stop(); } catch {}
      $('ambientPreview').textContent = preview ? 'Stop preview' : 'Preview';
    }

    const select = $('ambientSelect');
    for (const [id, name] of Object.entries(SOUNDS)) select.append(new Option(name, id));
    ui.enhance(select);
    select.value = SOUNDS[settings.ambient] ? settings.ambient : 'off';
    select.onchange = () => {
      settings.ambient = select.value;
      saveSettings();
      if (select.value !== 'off' && !timer.running) preview = true; // let people hear what they picked
      if (select.value === 'off') preview = false;
      sync();
    };
    const vol = $('ambientVolume');
    vol.value = settings.ambientVolume;
    vol.oninput = () => {
      settings.ambientVolume = Number(vol.value);
      saveSettings();
      if (master && current) master.gain.setTargetAtTime(level(), context().currentTime, 0.05);
    };
    $('ambientPreview').onclick = () => {
      if (settings.ambient === 'off') { settings.ambient = 'rain'; select.value = 'rain'; saveSettings(); }
      preview = !preview;
      sync();
    };
    renderHooks.push(sync);
    return { sync, stopPreview: () => { if (preview) { preview = false; sync(); } } };
  })();
  bindToggle('optAmbientBreaks', 'ambientBreaks', () => ambient.sync());

  /* ---------- Mini timer: a small always-on-top window (Document Picture-in-Picture) ---------- */
  const mini = (() => {
    const btn = $('miniBtn');
    if (!('documentPictureInPicture' in window)) return { toggle: () => toast('The mini timer needs Chrome or Edge on a computer.') };
    btn.hidden = false;
    const PLAY = '<svg viewBox="0 0 24 24"><path d="M7 5l12 7-12 7z"/></svg>';
    const PAUSE = '<svg viewBox="0 0 24 24"><path d="M8 5v14M16 5v14"/></svg>';
    const SKIP = '<svg viewBox="0 0 24 24"><path d="M6 5l9 7-9 7zM18 5v14"/></svg>';
    let win = null, ui = null;

    async function toggle() {
      if (win) { win.close(); return; }
      try {
        win = await documentPictureInPicture.requestWindow({ width: 300, height: 190 });
      } catch {
        return toast('The mini timer could not be opened.');
      }
      const doc = win.document;
      for (const link of document.querySelectorAll('link[rel="stylesheet"]')) {
        const copy = doc.createElement('link');
        copy.rel = 'stylesheet';
        copy.href = link.href;
        doc.head.append(copy);
      }
      doc.title = 'Pomodoro';
      doc.body.className = 'mini';
      doc.body.innerHTML = `<div class="mini-phase"></div><div class="mini-time"></div>
        <div class="mini-progress"><div></div></div><div class="mini-topic"></div>
        <div class="mini-controls">
          <button class="icon-btn" data-a="toggle"></button>
          <button class="mini-extend" data-a="extend" title="+5 minutes">+5</button>
          <button class="icon-btn" data-a="skip" title="Skip">${SKIP}</button>
        </div>`;
      ui = {
        phase: doc.querySelector('.mini-phase'), time: doc.querySelector('.mini-time'),
        fill: doc.querySelector('.mini-progress div'), topic: doc.querySelector('.mini-topic'),
        toggle: doc.querySelector('[data-a="toggle"]'), extend: doc.querySelector('[data-a="extend"]'),
        skip: doc.querySelector('[data-a="skip"]'),
      };
      ui.toggle.onclick = () => (timer.running ? pause() : start());
      ui.extend.onclick = () => extend();
      ui.skip.onclick = () => advance();
      doc.addEventListener('keydown', e => {
        if (e.key === ' ') { e.preventDefault(); timer.running ? pause() : start(); }
        else if (e.key.toLowerCase() === 'e') extend();
        else if (e.key.toLowerCase() === 's') advance();
      });
      win.addEventListener('pagehide', () => { win = ui = null; btn.classList.remove('active'); });
      btn.classList.add('active');
      update();
    }

    function update() {
      if (!ui) return;
      const doc = win.document;
      doc.documentElement.dataset.theme = settings.theme;
      doc.body.dataset.phase = timer.phase;
      ui.phase.textContent = el.phase.textContent;
      ui.time.textContent = el.timer.textContent;
      ui.time.classList.toggle('long', el.timer.textContent.length > 5);
      ui.fill.style.width = el.fill.style.width;
      const topic = currentItem() ? currentItem().topic : settings.intent;
      ui.topic.textContent = topic || '';
      ui.topic.hidden = !topic;
      const waiting = countdownMs() != null;
      ui.toggle.innerHTML = timer.running ? PAUSE : PLAY;
      ui.toggle.title = waiting ? 'Start now' : timer.running ? 'Pause' : 'Start';
      ui.skip.disabled = waiting;
      ui.extend.hidden = !started();
      doc.title = el.timer.textContent;
    }

    renderHooks.push(update);
    return { toggle, update };
  })();
  $('miniBtn').onclick = () => mini.toggle();

  /* ---------- Installable app (PWA) ---------- */
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
  {
    let deferred = null;
    const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
    if (standalone) $('installBox').hidden = true;
    window.addEventListener('beforeinstallprompt', e => {
      e.preventDefault();
      deferred = e;
      $('installBtn').hidden = false;
      $('installHint').textContent = 'Opens in its own window without browser bars, and works offline.';
    });
    $('installBtn').onclick = async () => {
      if (!deferred) return;
      deferred.prompt();
      await deferred.userChoice.catch(() => {});
      deferred = null;
      $('installBtn').hidden = true;
    };
    window.addEventListener('appinstalled', () => { $('installBox').hidden = true; toast('Installed — find Pomodoro with your other apps.'); });
  }

  /* ---------- Boot ---------- */
  // A timer that ran out while the page was closed: move on to the next phase, but don't auto-start
  // (no surprise music hours later). A page that was merely asleep in the background catches up fully.
  if (timer.running && remainingMs() <= 0) {
    step(true);
    saveTimer();
  }

  applyTheme();
  applyPanelPrefs();
  renderModes();
  render();
  panels.restore();
  updateWakeLock();
  wake();

  Spotify.handleRedirect()
    .then(done => {
      if (done) { toast('Spotify connected.'); openDrawer(true); }
      refreshSpotifyUI();
      music.poll();
    })
    .catch(err => { toast(err.message); refreshSpotifyUI(); });
})();
