// Exercises Timeline Lab: isolation, advancing time, weekday recall, sample provenance and reset.
import { expect, test, type Page } from '@playwright/test';

test.use({ timezoneId: 'Asia/Kolkata', locale: 'en-US' });

const simulated = (page: Page) => page.getByTestId('simulated-date');
const history = (page: Page) => page.getByRole('navigation', { name: 'Conversation history' });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
async function ask(page: Page, text: string) {
  const input = page.getByRole('textbox', { name: 'Message' });
  await input.fill(text);
  await input.press('Enter');
  await expect(input).toHaveValue('');
  await expect(button(page, 'Send')).toBeVisible();
  await expect(page.locator('.message.user').last()).toContainText(text);
}
async function resetLab(page: Page) {
  await button(page, 'Reset Lab').click();
  await button(page, 'Confirm reset').click();
  await expect(button(page, 'Load sample data')).toBeVisible();
}

test('a Lab question is recalled on the correct weekday after time advances, and Live is untouched', async ({ page }) => {
  await page.goto('/');
  await ask(page, 'Live-only question');
  await button(page, 'Timeline Lab').click();
  await expect(page.getByText('Timeline Lab simulates when you asked, not the past internet.', { exact: false })).toBeVisible();
  await expect(history(page)).not.toContainText('Live-only question');
  await page.getByLabel('Start date').fill('2026-11-03');
  await button(page, 'Start Lab').click();
  await expect(simulated(page)).toHaveText('Tuesday, November 3, 2026');
  await ask(page, 'Explain ceramic glazing');
  await expect(page.locator('.message.user time').first()).toContainText('Nov 3, 2026');
  await expect(page.getByLabel('Start date')).toHaveCount(0);

  await button(page, 'Advance 1 week').click();
  await expect(simulated(page)).toHaveText('Tuesday, November 10, 2026');
  await page.getByRole('button', { name: 'New chat' }).click();
  await ask(page, 'What did I ask last Tuesday?');
  const past = page.getByRole('region', { name: 'Past conversations' });
  await expect(past).toContainText('Explain ceramic glazing');
  await expect(past).toContainText('Nov 3, 2026');
  await expect(page.locator('.assistant').last()).toContainText('Nov 3, 2026');

  await button(page, 'Advance 1 day').click();
  await expect(simulated(page)).toHaveText('Wednesday, November 11, 2026');
  await page.getByLabel('Advance to', { exact: true }).fill('2026-12-01');
  await button(page, 'Advance to date').click();
  await expect(simulated(page)).toHaveText('Tuesday, December 1, 2026');
  await page.reload();
  await expect(simulated(page)).toHaveText('Tuesday, December 1, 2026');
  await expect(past).toContainText('Explain ceramic glazing');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);

  await button(page, 'Reset Lab').click();
  await button(page, 'Cancel').click();
  await expect(history(page)).toContainText('Explain ceramic glazing');
  await resetLab(page);
  await expect(history(page)).not.toContainText('Explain ceramic glazing');
  await button(page, 'Live').click();
  await expect(history(page)).toContainText('Live-only question');
});

test('sample history is visibly labelled, read-only, recalled by weekday and removed by reset', async ({ page }) => {
  await page.goto('/?workspace=lab');
  await button(page, 'Load sample data').click();
  await expect(simulated(page)).toHaveText('Tuesday, November 24, 2026');
  await expect(history(page).getByText('Sample', { exact: true })).toHaveCount(8);
  await ask(page, 'What did I ask last Tuesday?');
  const past = page.getByRole('region', { name: 'Past conversations' });
  await expect(past).toContainText('Nov 17, 2026');
  await expect(past).toContainText('sample');
  await expect(page.locator('.assistant').last()).toContainText('Sample answer (authored demonstration data)');
  await past.getByRole('button', { name: 'Open Quillbase backup schedule' }).click();
  await expect(page.locator('.message')).toHaveCount(2);
  await expect(page.locator('.message').getByText('Sample', { exact: true })).toHaveCount(2);
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeDisabled();
  await resetLab(page);
  await expect(history(page).getByText('Sample', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeEnabled();
});

test('the keyless sample comparison shows six labelled verdicts, survives reload and opens the original chat', async ({ page }) => {
  const outside: string[] = [];
  page.on('request', (request) => { if (new URL(request.url()).hostname !== '127.0.0.1') outside.push(request.url()); });
  await page.goto('/?workspace=lab');
  await button(page, 'Load sample data').click();
  await button(page, 'Run sample comparison').click();
  const card = page.getByRole('region', { name: 'Then vs Now' });
  const labels = ['Differs from earlier answer', 'Matches earlier answer', 'Not comparable', 'Sources conflict', 'Not confirmed', 'New'];
  await expect(page.getByRole('button', { name: 'Send' })).toBeVisible();
  await expect(card.locator('[data-verdict]')).toHaveText(labels);
  await expect(card).toContainText('nothing was searched');
  await expect(card).toContainText('Nov 19, 2026 (simulated)');
  await expect(card).toContainText('Authored sample, never retrieved');
  await expect(page.getByRole('list', { name: 'Search progress' })).toHaveCount(0);
  await page.reload();
  await expect(card.locator('[data-verdict]')).toHaveText(labels);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  await card.getByRole('button', { name: 'Open Photo storage: four services compared' }).click();
  await expect(page.locator('.message')).toHaveCount(2);
  await expect(page.locator('.message.assistant')).toContainText('Nimbora Pro costs $20 per month');
  expect(outside).toEqual([]);
  await resetLab(page);
});

test('the Lab reports a busy conflict instead of changing time during an answer', async ({ page }) => {
  await page.goto('/?workspace=lab');
  await page.route('**/api/lab/advance', (route) => route.fulfill({ status: 409, contentType: 'application/json',
    body: JSON.stringify({ code: 'LAB_BUSY', message: 'A Lab answer or change is in progress. Wait for it to finish.' }) }));
  await button(page, 'Advance 1 day').click();
  await expect(page.getByRole('alert')).toContainText('LAB_BUSY');
});
