const { test } = require('@playwright/test');
const { seed, clockAt, expect } = require('./helpers');

test.describe('Timer', () => {
  test.beforeEach(async ({ page }) => {
    await clockAt(page, 13);
  });

  test('starts, pauses, resumes and resets', async ({ page }) => {
    await seed(page);
    await page.goto('/');
    await expect(page.locator('#timer')).toHaveText('25:00');
    await page.click('#startBtn');
    await expect(page.locator('#startBtn')).toHaveText('Pause');
    await page.clock.runFor(60_000);
    await expect(page.locator('#timer')).toHaveText('24:00');
    await page.click('#startBtn');
    await expect(page.locator('#startBtn')).toHaveText('Resume');
    await page.clock.runFor(5 * 60_000);
    await expect(page.locator('#timer')).toHaveText('24:00'); // paused: no change
    await page.click('#resetBtn');
    await expect(page.locator('#timer')).toHaveText('25:00');
    await expect(page.locator('#startBtn')).toHaveText('Start');
  });

  test('modes change the length', async ({ page }) => {
    await seed(page);
    await page.goto('/');
    await page.click('#modes button:has-text("Deep Work")');
    await expect(page.locator('#timer')).toHaveText('50:00');
    await page.keyboard.press('3');
    await expect(page.locator('#timer')).toHaveText('90:00');
    await page.keyboard.press('1');
    await expect(page.locator('#timer')).toHaveText('25:00');
  });

  test('a finished session starts the break and is counted', async ({ page }) => {
    await seed(page, { settings: { autoBreak: true } });
    await page.goto('/');
    await page.keyboard.press(' ');
    await page.clock.runFor(25 * 60_000 + 1000);
    await expect(page.locator('#phaseLabel')).toHaveText('Break');
    await expect(page.locator('#startBtn')).toHaveText('Pause');
    await expect(page.locator('#stats')).toHaveText('1 session · 25 min focused today');
  });

  test('catches up when the tab was asleep', async ({ page }) => {
    await seed(page, { settings: { autoBreak: true, autoFocus: true } });
    await page.goto('/');
    await page.click('#startBtn');
    // 25 min focus + 5 min break have passed, and one minute of the next session
    await page.clock.fastForward(31 * 60_000);
    await expect(page.locator('#phaseLabel')).toHaveText('Focus');
    await expect(page.locator('#timer')).toHaveText('24:00');
    await expect(page.locator('#stats')).toContainText('1 session');
  });

  test('+5 min makes the current session longer', async ({ page }) => {
    await seed(page);
    await page.goto('/');
    await expect(page.locator('#extendBtn')).toHaveClass(/off/);
    await page.click('#startBtn');
    await page.click('#extendBtn');
    await expect(page.locator('#timer')).toHaveText('30:00');
    await expect(page.locator('#toast')).toContainText('focus now ends at 13:30');
    await page.keyboard.press('e');
    await expect(page.locator('#timer')).toHaveText('35:00');
  });

  test('skip moves to the next phase', async ({ page }) => {
    await seed(page);
    await page.goto('/');
    await page.keyboard.press('s');
    await expect(page.locator('#phaseLabel')).toHaveText('Break');
    await expect(page.locator('#timer')).toHaveText('05:00');
  });
});
