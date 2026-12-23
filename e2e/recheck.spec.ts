// Exercises a Live recheck against scripted providers: progress, choice, stopping, failure and reload.
import { expect, test, type Page } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  // Same page and client code, but an API whose store holds eligible earlier answers.
  await page.route('**/api/**', (route) => route.continue({ url: route.request().url().replace('/api/', '/recheck/api/') }));
  await page.goto('/');
});
const card = (page: Page) => page.getByRole('region', { name: 'Then vs Now' });
async function send(page: Page, text: string) {
  await page.getByRole('textbox', { name: 'Message' }).fill(text);
  // Enter does nothing until the first load has finished.
  await expect(page.getByRole('button', { name: 'Send' })).toBeEnabled();
  await page.getByRole('textbox', { name: 'Message' }).press('Enter');
}
const idle = (page: Page) => expect(page.getByRole('button', { name: 'Send' })).toBeVisible({ timeout: 15_000 });

test('an ambiguous recheck asks, shows real progress, then a sourced comparison that survives reload', async ({ page }) => {
  await send(page, 'Is the recommendation you gave me still valid?');
  const choices = page.getByRole('group', { name: 'Clarification choices' });
  await choices.getByRole('button', { name: 'Compare Hostly and Mistly' }).click();
  await expect(page.getByRole('list', { name: 'Search progress' })).toContainText('Hostly price');
  await idle(page);
  await expect(card(page).locator('[data-verdict]')).toHaveText(['Changed', 'Sources conflict']);
  await expect(card(page)).toContainText('Stored earlier sources and current sources');
  await expect(card(page).getByRole('link', { name: 'Hostly price page 1' })).toHaveAttribute('href', 'https://hostly1.example/');
  await expect(card(page).getByRole('link', { name: 'Old price page' })).toBeVisible();
  await expect(card(page)).toContainText('2 facts to check');
  const before = await card(page).innerText();
  await page.reload();
  await expect(card(page).locator('[data-verdict]')).toHaveCount(2);
  expect(await card(page).innerText()).toBe(before);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  await card(page).getByRole('button', { name: 'Open Compare Hostly and Mistly' }).click();
  await expect(page.locator('.message')).toHaveCount(2);
  await expect(page.locator('.message.assistant')).toContainText('Hostly costs $20 per month');
});

test('stopping during the search leaves no comparison and the chat still works', async ({ page }) => {
  await send(page, 'Has the Hostly price changed?');
  await expect(page.getByRole('list', { name: 'Search progress' })).toBeVisible();
  await page.getByRole('button', { name: 'Stop' }).click();
  await idle(page);
  await expect(page.getByText('Stopped', { exact: true })).toBeVisible();
  await expect(card(page)).toHaveCount(0);
  await send(page, 'Has the Hostly price changed?');
  await expect(card(page).locator('[data-verdict]')).toHaveCount(2);
});

test('when the model fails, every earlier fact is shown as not confirmed next to the collected sources', async ({ page }) => {
  await send(page, 'Has the Zedbox price changed?');
  await idle(page);
  await expect(page.getByRole('alert')).toContainText('PROVIDER_UNAVAILABLE');
  await expect(card(page).locator('[data-verdict]')).toHaveText(['Not confirmed', 'Not confirmed']);
  await expect(card(page)).toContainText('The AI model stopped before checking this.');
  await expect(page.getByRole('region', { name: 'Sources', exact: true })).toContainText('Zedbox price page 1');
});
