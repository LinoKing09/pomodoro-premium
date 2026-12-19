const { test } = require('@playwright/test');
const { seed, mockSpotify, addSessions, clockAt, settle, expect } = require('./helpers');

test.describe('Spotify', () => {
  test.beforeEach(async ({ page }) => {
    await clockAt(page, 13);
  });

  test('a planned start plays the focus playlist', async ({ page }) => {
    await seed(page, { spotify: true });
    const calls = await mockSpotify(page, { devices: [{ id: 'PHONE', name: 'iPhone', type: 'Smartphone', is_active: true }] });
    await page.goto('/');
    await addSessions(page, 'Math');
    await page.locator('#planList .start-input').first().fill('13:05');
    await page.locator('#timer').click();
    await expect(page.locator('#phaseLabel')).toHaveText('Starts at 13:05');
    expect(calls).toEqual([]);
    await page.clock.runFor(5 * 60_000 + 1000);
    await expect(page.locator('#startBtn')).toHaveText('Pause');
    await expect.poll(settle(page, () => calls)).toEqual(expect.arrayContaining(['play@', 'shuffle@', 'repeat@']));
  });

  test('warns before the start and falls back when the chosen device is offline', async ({ page }) => {
    await seed(page, { spotify: true, settings: { deviceId: 'PHONE', deviceName: 'iPhone' } });
    const calls = await mockSpotify(page, {
      devices: [{ id: 'LAPTOP', name: 'My Laptop', type: 'Computer', is_active: false }],
      offline: ['PHONE'],
    });
    await page.goto('/');
    await addSessions(page, 'Math');
    await page.locator('#planList .start-input').first().fill('13:05');
    await page.locator('#timer').click();
    await page.clock.runFor(3 * 60_000 + 30_000); // 90 s before the start
    await expect(page.locator('#toast')).toContainText('iPhone is offline');
    await page.clock.runFor(90_000 + 1000);
    await expect(page.locator('#toast')).toContainText('playing on My Laptop instead');
    await expect.poll(settle(page, () => calls)).toEqual(expect.arrayContaining(['play@PHONE', 'play@LAPTOP', 'shuffle@LAPTOP']));
  });

  test('warns when Spotify is not open anywhere', async ({ page }) => {
    await seed(page, { spotify: true });
    await mockSpotify(page, { devices: [] });
    await page.goto('/');
    await addSessions(page, 'Math');
    await page.locator('#planList .start-input').first().fill('13:01');
    await page.locator('#timer').click();
    await page.clock.runFor(5000);
    await expect(page.locator('#toast')).toContainText("Spotify isn't open on any device");
  });
});
