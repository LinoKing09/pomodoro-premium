const { test } = require('@playwright/test');
const { seed, mockSpotify, addSessions, clockAt, settle, expect } = require('./helpers');

const track = (id, name) => ({
  type: 'track', id, uri: `spotify:track:${id}`, name, duration_ms: 200_000,
  artists: [{ name: 'Kiyo & the Rain' }], album: { images: [] },
});
const player = {
  is_playing: true, progress_ms: 60_000, context: { uri: `spotify:playlist:${'F'.repeat(22)}` },
  item: track('t1', 'Paper Lanterns'), device: { id: 'LAPTOP', name: 'My Laptop', supports_volume: true, volume_percent: 50 },
};

test.describe('Music', () => {
  test.beforeEach(async ({ page }) => {
    await clockAt(page, 13);
  });

  test('now playing: simple line or the card with controls and queue', async ({ page }) => {
    await seed(page, { spotify: true });
    const calls = await mockSpotify(page, { player, queue: [track('t2', 'Tidepool'), track('t3', 'Library Window')] });
    await page.goto('/');
    await expect(page.locator('#npTitle')).toHaveText('Paper Lanterns — Kiyo & the Rain');
    await expect(page.locator('#npCard')).toBeHidden();

    await page.click('#settingsBtn');
    await expect(page.locator('#npStyleSeg button')).toHaveText(['Simple Player', 'Advanced Player']);
    await page.click('#npStyleSeg button[data-value="extended"]');
    await page.keyboard.press('Escape');
    await expect(page.locator('#npCard')).toBeVisible();
    await expect(page.locator('#nowPlaying')).toBeHidden();
    await expect(page.locator('#npSong')).toHaveText('Paper Lanterns');
    await expect(page.locator('#npArtist')).toHaveText('Kiyo & the Rain · Playlist F');
    await expect(page.locator('#npDevice')).toHaveText('My Laptop');

    await page.click('#npNext');
    await expect.poll(settle(page, () => calls)).toContain('next@');
    await page.click('#npPrev');
    await expect.poll(settle(page, () => calls)).toContain('previous@');

    await page.click('#npLike');
    await expect(page.locator('#npLike')).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => calls).toContain('PUT /me/tracks');

    await expect(page.locator('#npQueue')).toBeHidden();
    await page.click('#npQueueBtn');
    await expect(page.locator('#npQueueList b')).toHaveText(['Tidepool', 'Library Window']);
    await page.reload();
    await expect(page.locator('#npQueue')).toBeVisible(); // remembered
    await page.click('#npQueueBtn');
    await expect(page.locator('#npQueue')).toBeHidden();
  });

  test('the player can hide with the controls while the mouse rests (option)', async ({ page }) => {
    await seed(page, { spotify: true, settings: { autoHide: true, npStyle: 'extended' } });
    await mockSpotify(page, { player, devices: [{ id: 'LAPTOP', name: 'My Laptop', is_active: true }] });
    await page.goto('/');
    await page.click('#settingsBtn');
    await page.click('#optHidePlayer');
    await page.keyboard.press('Escape');
    await page.click('#startBtn');
    await page.clock.runFor(5000);
    await expect(page.locator('body')).toHaveClass(/idle/);
    await expect(page.locator('#npCard')).toBeHidden();
    await page.mouse.move(300, 300);
    await expect(page.locator('#npCard')).toBeVisible();
    // Without the option it only dims.
    await page.click('#settingsBtn');
    await page.click('#optHidePlayer');
    await page.keyboard.press('Escape');
    await page.clock.runFor(5000);
    await expect(page.locator('body')).toHaveClass(/idle/);
    await expect(page.locator('#npCard')).toBeVisible();
  });

  test('background colour follows the album cover (option)', async ({ page }) => {
    await page.route('https://i.scdn.co/**', route => route.fulfill({
      status: 200, contentType: 'image/svg+xml', headers: { 'Access-Control-Allow-Origin': '*' },
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#7a3cd6"/></svg>',
    }));
    const withCover = { ...player, item: { ...player.item, album: { images: [{ url: 'https://i.scdn.co/image/a' }] } } };
    await seed(page, { spotify: true });
    await mockSpotify(page, { player: withCover });
    await page.goto('/');
    await expect(page.locator('#npTitle')).toBeVisible();
    await expect(page.locator('body')).not.toHaveClass(/tinted/);
    await page.click('#settingsBtn');
    await page.click('#optCoverTint');
    await expect(page.locator('body')).toHaveClass(/tinted/);
    const bg = await page.evaluate(() => document.body.style.getPropertyValue('--bg2'));
    expect(bg).toMatch(/^hsl\(26\d /); // purple hue
    // It fades over instead of jumping: right after the switch the colour is still on its way.
    const shown = () => page.evaluate(() => getComputedStyle(document.body).getPropertyValue('--bg2'));
    const early = await shown();
    await page.waitForTimeout(2000);
    const late = await shown();
    expect(late).not.toBe(early);
    await page.waitForTimeout(300);
    expect(await shown()).toBe(late); // and then it stays
    await page.click('#optCoverTint');
    await expect(page.locator('body')).not.toHaveClass(/tinted/);
  });

  test('separate volume for focus and breaks', async ({ page }) => {
    await seed(page, { spotify: true, settings: { fade: false, phaseVolume: { on: true, focus: 70, break: 30 } } });
    const calls = await mockSpotify(page, { player, devices: [{ id: 'LAPTOP', name: 'My Laptop', is_active: true }] });
    await page.goto('/');
    await page.click('#settingsBtn');
    await expect(page.locator('#phaseVolumeBox')).toBeVisible();
    await expect(page.locator('#phaseVolumeBox .hint')).toHaveText('Not available on Apple devices (iPhone, iPad).');
    await page.keyboard.press('Escape');
    await page.click('#startBtn');
    await expect.poll(settle(page, () => calls)).toContain('volume=70');
  });

  test('a planned session can have its own music', async ({ page }) => {
    await seed(page, { spotify: true, settings: { sessionMusic: true } });
    const calls = await mockSpotify(page, { devices: [] });
    await page.route('https://api.spotify.com/v1/me/playlists*', route => route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ items: [{ id: 'C'.repeat(22), uri: `spotify:playlist:${'C'.repeat(22)}`, name: 'Classical for Studying', type: 'playlist', images: [], tracks: { total: 40 }, owner: { display_name: 'Spotify' } }] }),
    }));
    await page.goto('/');
    await addSessions(page, 'Math', 'Chemistry');
    const chips = page.locator('#planList .plan-row.focus .music-chip');
    await expect(chips).toHaveText(['+ Music', '+ Music']);
    await chips.first().click();
    await expect(page.locator('#pickerTitle')).toHaveText('Music for “Math”');
    await page.locator('#pickerList button', { hasText: 'Classical for Studying' }).click();
    await expect(chips).toHaveText(['Classical for Studying', '+ Music']);

    await page.click('#startBtn');
    await expect.poll(settle(page, () => calls)).toContain(`context:${'C'.repeat(22)}`);

    // Turned off: chips disappear, the standard focus music is used again
    await page.click('#settingsBtn');
    await page.click('#optSessionMusic');
    await page.keyboard.press('Escape');
    await expect(chips.first()).toBeHidden();
  });
});
