// Shared helpers for the end-to-end tests.
const { expect } = require('@playwright/test');

/** Seeds localStorage once per test (reloads keep what the app saved). */
async function seed(page, { settings = {}, plan, spotify = false } = {}) {
  await page.addInitScript(([settings, plan, spotify]) => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.clear();
    const pl = id => ({ id, uri: `spotify:playlist:${id}`, name: `Playlist ${id[0]}`, total: 10 });
    const s = { autoHide: false, sound: false, ...settings };
    if (spotify) {
      s.clientId = '0123456789abcdef0123456789abcdef';
      s.playlists = { focus: pl('F'.repeat(22)), break: pl('B'.repeat(22)) };
      localStorage.setItem('pomo.spotify.token', JSON.stringify({ access_token: 't', refresh_token: 'r', expires_at: Date.now() + 3e6, scope: 'user-library-read user-library-modify' }));
    }
    localStorage.setItem('pomo.settings', JSON.stringify(s));
    if (plan) localStorage.setItem('pomo.plan', JSON.stringify(plan));
  }, [settings, plan, spotify]);
}

/**
 * Fakes the Spotify Web API. Returns the list of playback requests ("play@device", …).
 * `devices`: what /me/player/devices reports; `offline`: device ids that answer 404.
 */
async function mockSpotify(page, { devices = [], offline = [], player = null, queue = [] } = {}) {
  const calls = [];
  await page.route('https://api.spotify.com/**', route => {
    const req = route.request();
    const url = new URL(req.url());
    const device = url.searchParams.get('device_id') || '';
    if (req.method() !== 'GET' && !url.pathname.startsWith('/v1/me/player')) {
      calls.push(`${req.method()} ${url.pathname.replace('/v1', '')}`);
      return route.fulfill({ status: 200, body: '' });
    }
    if (req.method() === 'POST') {
      calls.push(`${url.pathname.replace('/v1/me/player/', '')}@${device}`);
      return route.fulfill({ status: 204 });
    }
    if (req.method() === 'PUT') {
      const body = req.postDataJSON() || null;
      if (body?.context_uri) calls.push(`context:${body.context_uri.split(':').pop()}`);
      if (url.searchParams.get('volume_percent')) calls.push(`volume=${url.searchParams.get('volume_percent')}`);
      calls.push(`${url.pathname.replace('/v1/me/player/', '')}@${device}`);
      if (offline.includes(device)) {
        return route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ error: { status: 404, message: 'Device not found' } }) });
      }
      return route.fulfill({ status: 204 });
    }
    let body = {};
    if (url.pathname === '/v1/me') body = { display_name: 'Tester' };
    else if (url.pathname === '/v1/me/player/devices') body = { devices };
    else if (url.pathname === '/v1/me/playlists') body = { items: [] };
    else if (url.pathname === '/v1/me/player/queue') body = { queue };
    else if (url.pathname === '/v1/me/tracks/contains') body = [false];
    else if (url.pathname === '/v1/me/player') return player ? route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(player) }) : route.fulfill({ status: 204 });
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
  return calls;
}

/** Kinds and times of the schedule rows, e.g. "focus 13:00", "break 13:25", "gap 14:00". */
async function planRows(page) {
  return page.$$eval('#planList .plan-row:not(.past)', rows => rows.map(r => {
    const input = r.querySelector('.start-input:not([hidden])');
    return `${r.dataset.kind} ${input ? input.value : r.querySelector('.t1').textContent}`;
  }));
}

async function topics(page) {
  return page.$$eval('#planList .plan-row.focus:not(.past) .topic', els => els.map(e => e.value));
}

/** Adds sessions to the schedule with the given topics. */
async function addSessions(page, ...names) {
  if (!(await page.isVisible('#planPanel'))) await page.click('#planBtn');
  for (const name of names) {
    await page.click('#planAdd');
    if (name) await page.keyboard.type(name);
  }
  await page.locator('#timer').click();
}

const at = (h, m = 0) => new Date(2026, 11, 14, h, m, 0); // a Monday

/** A paused fake clock: time only moves with clock.runFor / fastForward, so times are exact. */
async function clockAt(page, h, m = 0) {
  await page.clock.install({ time: new Date(at(h, m).getTime() - 1000) });
  await page.clock.pauseAt(at(h, m));
}

/** Lets app timers (e.g. the short waits between Spotify requests) run while polling. */
const settle = (page, fn) => async () => { await page.clock.runFor(400); return fn(); };

module.exports = { seed, mockSpotify, planRows, topics, addSessions, at, clockAt, settle, expect };
