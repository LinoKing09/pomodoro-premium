const { test } = require('@playwright/test');
const { seed, addSessions, clockAt, expect } = require('./helpers');

async function createMode(page, name, focusSteps = 0) {
  if (await page.locator('#customBar').isHidden()) await page.click('#customToggle');
  await page.click('#customBar .cmode-add');
  await page.fill('.mode-dialog .mode-name', name);
  for (let i = 0; i < focusSteps; i++) await page.click('.stepper[data-key="focus"] .step-btn[data-d="1"]');
  await page.click('.mode-dialog .dialog-ok');
  await expect(page.locator('.mode-dialog')).toHaveCount(0);
}

test.describe('Own modes', () => {
  test.beforeEach(async ({ page }) => {
    await clockAt(page, 13);
  });

  test('the Custom button folds out a bar with a + to make a mode', async ({ page }) => {
    await seed(page);
    await page.goto('/');
    await expect(page.locator('#customBar')).toBeHidden();
    await page.click('#customToggle');
    await expect(page.locator('#customToggle')).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('#customBar .cmode')).toHaveCount(0);
    await expect(page.locator('#customBar .cmode-add')).toHaveText('New mode');
    await page.keyboard.press('Escape');
    await expect(page.locator('#customBar')).toBeHidden();
    await page.click('#customToggle');
    await page.mouse.click(640, 700); // outside closes it too
    await expect(page.locator('#customBar')).toBeHidden();
  });

  test('a new mode is named, set up, picked and kept', async ({ page }) => {
    await seed(page);
    await page.goto('/');
    await page.click('#customToggle');
    await page.click('#customBar .cmode-add');
    await page.click('.mode-dialog .dialog-ok'); // no name yet: stays open
    await expect(page.locator('.mode-dialog')).toHaveCount(1);
    await page.keyboard.press('Escape'); // closes only the dialog
    await expect(page.locator('#customBar')).toBeVisible();
    await createMode(page, 'Exam prep', 1); // 45 → 50 minutes focus
    await expect(page.locator('#customBar')).toBeHidden();
    await expect(page.locator('#customToggle')).toHaveText('Exam prep50/10');
    await expect(page.locator('#customToggle')).toHaveClass(/active/);
    await expect(page.locator('#timer')).toHaveText('50:00');
    await page.reload();
    await expect(page.locator('#customToggle')).toHaveText('Exam prep50/10');
    await expect(page.locator('#timer')).toHaveText('50:00');
    // It shows up in the schedule's mode menu, and key 4 picks it.
    await page.click('#modes button:has-text("Classic")');
    await addSessions(page, 'Math');
    await page.locator('#planList .cselect.preset').first().click();
    await expect(page.locator('.cmenu-item')).toHaveText(['Classic', 'Deep Work', 'Flow State', 'Exam prep']);
    await page.keyboard.press('Escape');
    await page.click('#planBtn');
    await page.locator('body').press('4');
    await expect(page.locator('#timer')).toHaveText('50:00');
  });

  test('modes can be changed and deleted later', async ({ page }) => {
    await seed(page);
    await page.goto('/');
    await createMode(page, 'Reading');
    await addSessions(page, 'Novel');
    await expect(page.locator('#timer')).toHaveText('45:00');
    await page.click('#customToggle');
    await page.click('#customBar .cmode:has-text("Reading") .cmode-edit');
    await expect(page.locator('.mode-dialog .mode-name')).toHaveValue('Reading');
    await page.fill('.mode-dialog .mode-name', 'Long reads');
    await page.fill('.stepper[data-key="focus"] input', '60');
    await page.click('.mode-dialog .dialog-ok');
    await expect(page.locator('#timer')).toHaveText('60:00');
    await expect(page.locator('#customBar .cmode')).toHaveText(['Long reads60/10']);
    await expect(page.locator('#planList .cselect.preset').first()).toHaveText('Long reads');

    await page.click('#customBar .cmode .cmode-edit');
    await page.click('.mode-dialog .dialog-delete');
    await expect(page.locator('.dialog')).toContainText('Sessions in your schedule with this mode switch to Classic.');
    await page.click('.dialog .dialog-ok');
    await expect(page.locator('#customBar .cmode')).toHaveCount(0);
    await expect(page.locator('#timer')).toHaveText('25:00');
    await expect(page.locator('#modes .mode.active')).toHaveText('Classic25/5');
    await expect(page.locator('#planList .cselect.preset').first()).toHaveText('Classic');
  });

  for (const width of [1280, 390]) {
    test(`too many modes wrap into more rows (${width}px)`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      const customModes = ['Exam prep', 'Reading', 'Vocab sprint', 'Math drills', 'Essay writing', 'Lab report', 'Revision']
        .map((name, i) => ({ id: `m${i}`, name, focus: 40, break: 8, long: 20 }));
      await seed(page, { settings: { customModes } });
      await page.goto('/');
      await page.click('#customToggle');
      const boxes = await page.locator('#customBar > *').evaluateAll(els => els.map(e => e.getBoundingClientRect()).map(r => ({ top: r.top, left: r.left, right: r.right })));
      expect(new Set(boxes.map(b => Math.round(b.top))).size).toBeGreaterThan(1);
      for (const b of boxes) { expect(b.left).toBeGreaterThanOrEqual(0); expect(b.right).toBeLessThanOrEqual(width); }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    });
  }

  test('the old single Custom mode is kept as an own mode', async ({ page }) => {
    await seed(page, { settings: { mode: 'custom', custom: { focus: 40, break: 8, long: 20 } } });
    await page.goto('/');
    await expect(page.locator('#customToggle')).toHaveText('Custom40/8');
    await expect(page.locator('#timer')).toHaveText('40:00');
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('pomo.settings')).custom)).toBeUndefined();
  });
});
