// A message that the server did not accept returns to the composer. One that it did accept is never sent twice.
import { expect, test, type Page, type Route } from '@playwright/test';

const composer = (page: Page) => page.getByRole('textbox', { name: 'Message' });
const turns = '**/api/conversations/*/turns';
async function send(page: Page, text: string) {
  await composer(page).fill(text);
  await expect(page.getByRole('button', { name: 'Send' })).toBeEnabled();
  await composer(page).press('Enter');
}
const idle = (page: Page) => expect(page.getByRole('button', { name: 'Send' })).toBeVisible();

test('refused and failed sends keep the draft in a new and an existing chat', async ({ page }) => {
  await page.goto('/');
  await send(page, 'hello');
  await expect(page.locator('.message.assistant')).toHaveCount(1);
  await idle(page);
  const failures: [string, (route: Route) => Promise<void>, RegExp][] = [
    ['network', (route) => route.abort('connectionrefused'), /./],
    ['409', (route) => route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ code: 'TURN_IN_PROGRESS', message: 'A turn is in progress.' }) }), /TURN_IN_PROGRESS/],
    ['422', (route) => route.fulfill({ status: 422, contentType: 'application/json', body: JSON.stringify({ code: 'INVALID_REQUEST', message: 'Enter a message.' }) }), /INVALID_REQUEST/],
  ];
  for (const [name, fail, message] of failures) {
    await page.route(turns, fail);
    await send(page, 'Draft for ' + name);
    await expect(composer(page)).toHaveValue('Draft for ' + name);
    await expect(page.getByRole('alert')).toContainText(message);
    await expect(page.locator('.message.user')).toHaveCount(1);
    await page.unroute(turns);
  }
  await composer(page).press('Enter');
  await expect(page.locator('.message.user')).toHaveCount(2);
  await idle(page);
  await expect(composer(page)).toHaveValue('');
  await page.getByRole('button', { name: 'New chat' }).click();
  await page.route('**/api/conversations', (route) => route.request().method() === 'POST' ? route.abort() : route.continue());
  await send(page, 'First words');
  await expect(composer(page)).toHaveValue('First words');
});

test('an accepted message whose reply is lost is shown once and does not return as a draft', async ({ page }) => {
  await page.goto('/');
  await page.route(turns, async (route) => { await route.fetch(); await route.abort('connectionreset'); });
  await send(page, 'hello');
  await idle(page);
  await expect(page.locator('.message.user')).toHaveCount(1);
  await expect(composer(page)).toHaveValue('');
  await page.unroute(turns);
  await page.reload();
  await expect(page.locator('.message.user')).toHaveCount(1);
  // A stream that breaks after it started also belongs to an accepted message.
  await page.route(turns, async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, body: (await response.text()).split('\n\n').slice(0, 1).join('\n\n') + '\n\n' });
  });
  await send(page, 'thanks');
  await expect(page.getByRole('alert')).toContainText('closed early');
  await expect(page.locator('.message.user')).toHaveCount(2);
  await expect(composer(page)).toHaveValue('');
});

test('sending again after a lost reply and a failed refresh cannot store the message twice', async ({ page }) => {
  await page.goto('/');
  await send(page, 'hello');
  await idle(page);
  let cut = true;
  await page.route(turns, async (route) => { if (!cut) return route.continue(); await route.fetch(); await route.abort('connectionreset'); });
  await page.route(/\/api\/conversations\/[\w-]+$/, (route) => cut ? route.abort() : route.continue());
  await send(page, 'thanks');
  await expect(composer(page)).toHaveValue('thanks');
  cut = false;
  await composer(page).press('Enter');
  await idle(page);
  await expect(page.locator('.message.user')).toHaveCount(2);
  await expect(composer(page)).toHaveValue('');
});
