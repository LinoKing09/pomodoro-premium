const { test } = require('@playwright/test');
const { seed, clockAt, expect } = require('./helpers');

test('weekly statistics show the focus time', async ({ page }) => {
  await clockAt(page, 13);
  await seed(page, { settings: { autoBreak: true } });
  await page.goto('/');
  await page.click('#startBtn');
  await page.clock.runFor(25 * 60_000 + 1000);
  await page.click('#statsBtn');
  await expect(page.locator('#statsPanel')).toBeVisible();
  await expect(page.locator('#statsTotal')).toHaveText('25 min');
  await expect(page.locator('#statsSessions')).toHaveText('1 session');
});

test('themes switch', async ({ page }) => {
  await seed(page);
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'midnight');
  await page.keyboard.press('t');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'pomodoro');
});

test('background animations: up to three, swap and remove', async ({ page }) => {
  await seed(page);
  await page.goto('/');
  await expect(page.locator('#bgFx')).toBeHidden();
  await page.click('#settingsBtn');
  for (const name of ['Aurora', 'Rain', 'Fireflies']) {
    await page.click('#animAdd');
    await page.locator('.cmenu-item', { hasText: name }).click();
  }
  await expect(page.locator('.anim-chip')).toHaveText(['Aurora', 'Rain', 'Fireflies']);
  await expect(page.locator('#animAdd')).toBeDisabled();
  await expect(page.locator('#animHint')).toHaveText('Three at once is the maximum.');
  await expect(page.locator('#bgFx')).toBeVisible();
  // Something is drawn.
  await expect.poll(() => page.evaluate(() => {
    const c = document.getElementById('bgFx');
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let lit = 0;
    for (let i = 3; i < d.length; i += 4 * 16) if (d[i]) lit++;
    return lit;
  })).toBeGreaterThan(100);
  // Swap one: animations already chosen can't be picked twice.
  await page.locator('.anim-chip .anim-name', { hasText: 'Rain' }).click();
  await expect(page.locator('.cmenu-item:disabled')).toHaveText(['Aurora', 'Fireflies']);
  await page.locator('.cmenu-item', { hasText: 'Snow' }).click();
  await expect(page.locator('.anim-chip')).toHaveText(['Aurora', 'Snow', 'Fireflies']);
  await page.reload();
  await page.click('#settingsBtn');
  await expect(page.locator('.anim-chip')).toHaveText(['Aurora', 'Snow', 'Fireflies']); // kept
  for (let i = 0; i < 3; i++) await page.locator('.anim-remove').first().click();
  await expect(page.locator('.anim-chip')).toHaveCount(0);
  await expect(page.locator('#animStrengthRow')).toBeHidden();
  await expect(page.locator('#bgFx')).toBeHidden({ timeout: 4000 }); // after fading out
});

for (const width of [390, 360, 320]) {
  test(`phone layout fits ${width}px without sideways scrolling`, async ({ page }) => {
    await page.setViewportSize({ width, height: 760 });
    await seed(page);
    await page.goto('/');
    await page.click('#planBtn');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    await expect(page.locator('#timer')).toBeInViewport();
  });
}

test('ambient sound preview follows the settings', async ({ page }) => {
  await seed(page);
  await page.goto('/');
  await page.click('#settingsBtn');
  await page.locator('#ambientSelect + .cselect').click();
  await page.locator('.cmenu-item', { hasText: 'Rain' }).click();
  await expect(page.locator('#ambientSelect + .cselect')).toHaveText('Rain');
  await expect(page.locator('#ambientPreview')).toHaveText('Stop preview');
  await page.click('#ambientPreview');
  await expect(page.locator('#ambientPreview')).toHaveText('Preview');
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('pomo.settings')).ambient);
  expect(stored).toBe('rain');
});

test('mini timer mirrors the main timer', async ({ page, context }) => {
  // Stand-in for Document Picture-in-Picture, which headless Chromium lacks.
  await page.addInitScript(() => {
    window.documentPictureInPicture = { requestWindow: async () => window.open('about:blank', 'pip', 'width=300,height=190') };
  });
  await seed(page, { settings: { intent: 'Physics' } });
  await page.goto('/');
  await expect(page.locator('#miniBtn')).toBeVisible();
  const [mini] = await Promise.all([context.waitForEvent('page'), page.click('#miniBtn')]);
  await expect(mini.locator('.mini-time')).toHaveText('25:00');
  await expect(mini.locator('.mini-topic')).toHaveText('Physics');
  await mini.click('[data-a="toggle"]');
  await expect(page.locator('#startBtn')).toHaveText('Pause');
  await mini.click('[data-a="extend"]');
  await expect(page.locator('#timer')).toHaveText(/^(30:00|29:5\d)$/);
});

test.describe('offline', () => {
  test.use({ serviceWorkers: 'allow' });
  test('the app loads and runs without a connection once installed', async ({ page, context }) => {
    await page.goto('/');
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload();
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
    await context.setOffline(true);
    await page.reload();
    await expect(page.locator('#timer')).toHaveText('25:00');
    await page.click('#startBtn');
    await expect(page.locator('#startBtn')).toHaveText('Pause');
    await context.setOffline(false);
  });
});
