const { test } = require('@playwright/test');
const { seed, planRows, topics, addSessions, clockAt, expect } = require('./helpers');

test.describe('Schedule', () => {
  test.beforeEach(async ({ page }) => {
    await clockAt(page, 13);
  });

  test('sessions get clock times and no break after the last one', async ({ page }) => {
    await seed(page);
    await page.goto('/');
    await addSessions(page, 'Math', 'Physics');
    expect(await planRows(page)).toEqual(['focus 13:00', 'break 13:25', 'focus 13:30']);
    await expect(page.locator('#planSummary')).toHaveText('2 sessions · done at 13:55');
    await expect(page.locator('#intent')).toHaveValue('Math');
  });

  test('the schedule ends after the last session', async ({ page }) => {
    await seed(page, { settings: { autoBreak: true, autoFocus: true } });
    await page.goto('/');
    await addSessions(page, 'Math', 'Physics');
    await page.click('#startBtn');
    await page.clock.runFor(30 * 60_000 + 1000);
    await expect(page.locator('#intent')).toHaveValue('Physics');
    await page.clock.runFor(25 * 60_000);
    await expect(page.locator('#toast')).toHaveText('Schedule complete. Nice work!');
    await expect(page.locator('#phaseLabel')).toHaveText('Focus');
    await expect(page.locator('#startBtn')).toHaveText('Start');
    await expect(page.locator('#stats')).toHaveText('2 sessions · 50 min focused today');
  });

  test('a later session can have its own start time', async ({ page }) => {
    await seed(page, { settings: { autoBreak: true, autoFocus: true } });
    await page.goto('/');
    await addSessions(page, 'Math', 'Physics', 'English');
    const third = page.locator('#planList .plan-row.focus .start-input').nth(2);
    await third.fill('16:00');
    await third.press('Enter');
    expect(await planRows(page)).toEqual(['focus 13:00', 'break 13:25', 'focus 13:30', 'break 13:55', 'gap 14:00', 'focus 16:00']);
    await expect(page.locator('#planList .plan-row.gap .label')).toHaveText('Free · 2 h');
    await expect(page.locator('#planSummary')).toHaveText('3 sessions · done at 16:25');

    await page.click('#startBtn');
    await page.clock.runFor(61 * 60_000);
    // After the second session's break: count down to 16:00
    await expect(page.locator('#phaseLabel')).toHaveText('Starts at 16:00');
    await expect(page.locator('#startBtn')).toHaveText('Start now');
    await page.clock.runFor((16 * 60 - (14 * 60 + 1)) * 60_000 + 2000);
    await expect(page.locator('#phaseLabel')).toHaveText('Focus');
    await expect(page.locator('#startBtn')).toHaveText('Pause');
    await expect(page.locator('#intent')).toHaveValue('English');
  });

  test('the first session can be planned for later and starts by itself', async ({ page }) => {
    await seed(page);
    await page.goto('/');
    await addSessions(page, 'Math');
    await page.locator('#planList .start-input').first().fill('1415');
    await page.locator('#timer').click();
    await expect(page.locator('#phaseLabel')).toHaveText('Starts at 14:15');
    await expect(page.locator('#timer')).toHaveText('1:15:00');
    await expect(page.locator('#planNow')).toBeVisible();
    await page.clock.runFor(75 * 60_000 + 1000);
    await expect(page.locator('#phaseLabel')).toHaveText('Focus');
    await expect(page.locator('#startBtn')).toHaveText('Pause');
  });

  test('sessions can be reordered by keyboard and by dragging', async ({ page }) => {
    await seed(page);
    await page.goto('/');
    await addSessions(page, 'A', 'B', 'C');
    const grip = n => page.locator('#planList .plan-row.focus .grip').nth(n);

    await grip(0).focus();
    await page.keyboard.press('ArrowDown');
    expect(await topics(page)).toEqual(['B', 'A', 'C']);
    await expect(page.locator('#intent')).toHaveValue('B'); // the timer follows the first session

    await page.locator('#planList .plan-row.focus').nth(2).hover();
    const from = await grip(2).boundingBox();
    const to = await page.locator('#planList .plan-row.focus').first().boundingBox();
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + from.width / 2, to.y + 10, { steps: 12 });
    await page.mouse.up();
    expect(await topics(page)).toEqual(['C', 'B', 'A']);

    // A session that is running stays first
    await page.click('#startBtn');
    await expect(grip(0)).toBeHidden();
    await grip(2).focus();
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowUp');
    expect(await topics(page)).toEqual(['C', 'A', 'B']);
  });

  test('templates can be saved and loaded', async ({ page }) => {
    await seed(page);
    page.on('dialog', d => (d.type() === 'prompt' ? d.accept('Exam prep') : d.accept()));
    await page.goto('/');
    await addSessions(page, 'Math', 'Physics');
    await page.locator('#planList .start-input').nth(1).fill('15:00');
    await page.locator('#timer').click();
    await page.click('#tplBtn');
    await expect(page.locator('#tplEmpty')).toBeVisible();
    await page.click('#tplSave');
    await expect(page.locator('#tplList li')).toHaveCount(1);
    await expect(page.locator('#tplList small')).toHaveText('2 sessions · 55 min · Math, Physics');

    await page.keyboard.press('Escape');
    await page.click('#planClear');
    await expect(page.locator('#planEmpty')).toBeVisible();

    await page.click('#tplBtn');
    await page.click('#tplList .load');
    expect(await topics(page)).toEqual(['Math', 'Physics']);
    expect(await planRows(page)).toEqual(['focus 13:00', 'break 13:25', 'gap 13:30', 'focus 15:00']);
    await expect(page.locator('#intent')).toHaveValue('Math');

    // Survives a reload
    await page.reload();
    await page.click('#tplBtn');
    await expect(page.locator('#tplList strong')).toHaveText('Exam prep');
  });
});
