// Drives the real interface with no provider keys and a temporary database. One headless Chromium page.
// Usage (from the repository root): node reviews/independent-phase-5/scripts/ui-audit.mjs <screenshot dir> [output.json]
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from '@playwright/test';

const [shots, output] = process.argv.slice(2);
mkdirSync(shots, { recursive: true });
const dataDir = mkdtempSync(join(tmpdir(), 'continuum-ui-'));
// Blank keys take precedence over any .env file, so no live provider can be configured.
const env = { ...process.env, GEMINI_API_KEY: ' ', TAVILY_API_KEY: ' ', GROQ_API_KEY: ' ', DATA_DIR: dataDir, PORT: '8791' };
const children = [spawn(process.execPath, ['--no-warnings', '--import', 'tsx', 'server/src/index.ts'], { env, stdio: 'ignore' }),
  spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--port', '5190'], { env, stdio: 'ignore' })];
const base = 'http://127.0.0.1:5190/';
const facts = {};
let browser;
try {
  for (let i = 0; i < 60; i++) { try { if ((await fetch(base + 'api/health')).ok) break; } catch { /* Not ready. */ } await sleep(500); }
  facts.health = await (await fetch(base + 'api/health')).json();
  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const external = [];
  page.on('request', (request) => { if (!request.url().startsWith('http://127.0.0.1') && !request.url().startsWith('data:')) external.push(request.url()); });
  const idle = () => page.waitForFunction(() => !document.querySelector('.new-chat')?.disabled);
  const shot = (name, fullPage = false) => page.screenshot({ path: join(shots, name + '.png'), fullPage });
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  const focused = () => page.evaluate(() => { const el = document.activeElement; return el === document.body ? 'body (focus lost)' : el.tagName + ' ' + (el.id || el.textContent.trim().slice(0, 30)); });

  await page.goto(base); await idle(); await shot('01-keyless-desktop');
  facts.landing = await page.evaluate(() => ({ text: document.querySelector('.workspace').innerText, buttons: [...document.querySelectorAll('button')].map((b) => b.innerText) }));

  // A failed send in an existing chat.
  await page.fill('#message', 'What did I ask yesterday?'); await page.keyboard.press('Enter'); await page.waitForSelector('article.assistant .markdown'); await idle();
  await page.route('**/turns', (route) => route.abort());
  await page.fill('#message', 'A long question that I typed carefully'); await page.keyboard.press('Enter'); await page.waitForSelector('[role=alert]'); await idle();
  facts.failedSend = { alert: await page.innerText('[role=alert]'), draftKept: await page.inputValue('#message') }; await page.unroute('**/turns');
  await page.route('**/turns', (route) => route.fulfill({ status: 409, contentType: 'application/json', body: '{"code":"TURN_IN_PROGRESS","message":"A turn is in progress."}' }));
  await page.fill('#message', 'Second careful question'); await page.keyboard.press('Enter'); await page.waitForFunction(() => document.querySelector('[role=alert]')?.textContent.includes('TURN_IN_PROGRESS')); await idle();
  facts.busySend = { alert: await page.innerText('[role=alert]'), draftKept: await page.inputValue('#message') }; await page.unroute('**/turns');
  await page.fill('#message', 'What does Harborbase cost now?'); await page.keyboard.press('Enter'); await page.waitForFunction(() => document.querySelectorAll('article.assistant').length === 2); await idle();
  facts.keylessResearch = { alert: await page.locator('[role=alert]').allInnerTexts(), message: await page.locator('article.assistant').last().innerText() };

  // The core demonstration.
  await page.getByRole('button', { name: 'Timeline Lab', exact: true }).click(); await idle(); await shot('02-lab-empty');
  await page.getByRole('button', { name: 'Load sample data' }).click(); await page.waitForSelector('text=Run sample comparison'); await idle();
  facts.focusAfterLoad = await focused();
  await page.getByRole('button', { name: 'Run sample comparison' }).click(); await page.waitForSelector('.then-now-row'); await idle();
  facts.focusAfterDemo = await focused();
  await shot('03-comparison-desktop'); await shot('03-comparison-desktop-full', true);
  facts.comparison = await page.evaluate(() => ({ rows: document.querySelectorAll('.then-now-row').length, height: Math.round(document.querySelector('.then-now').getBoundingClientRect().height), viewport: innerHeight,
    top: Math.round(document.querySelector('.then-now').getBoundingClientRect().top), headline: document.querySelector('.then-now strong').innerText, badges: [...document.querySelectorAll('.then-now-row .badge')].map((b) => [b.innerText, getComputedStyle(b).color, getComputedStyle(b).backgroundColor]) }));
  const url = page.url(); await page.reload(); await page.waitForSelector('.then-now-row');
  facts.reload = { rows: await page.locator('.then-now-row').count(), sameUrl: page.url() === url, scrollY: await page.evaluate(() => scrollY), pageHeight: await page.evaluate(() => document.documentElement.scrollHeight) };

  // Keyboard: how many stops from the top of the page to the message field.
  await page.evaluate(() => { document.activeElement?.blur(); scrollTo(0, 0); });
  let stops = 0; const path = []; for (; stops < 60; stops++) { await page.keyboard.press('Tab'); const at = await focused(); path.push(at); if (at.startsWith('TEXTAREA')) break; }
  facts.keyboard = { stopsToComposer: stops + 1, path };
  facts.structure = await page.evaluate(() => ({ title: document.title, h1: document.querySelectorAll('h1').length, headings: [...document.querySelectorAll('h1,h2,h3,h4')].map((h) => h.tagName + ' ' + h.innerText.slice(0, 40)), skipLink: Boolean(document.querySelector('a[href^="#"]')),
    controls: [...document.querySelectorAll('button')].map((b) => b.innerText).filter((text) => /delete|rename|search/i.test(text)) }));

  await page.setViewportSize({ width: 375, height: 812 }); await page.reload(); await page.waitForSelector('.then-now-row'); await shot('04-comparison-mobile'); await shot('04-comparison-mobile-full', true);
  facts.mobile = { overflow: await overflow(), pageHeight: await page.evaluate(() => document.documentElement.scrollHeight), answerStartsAt: await page.evaluate(() => Math.round(document.querySelector('.messages').getBoundingClientRect().top + scrollY)),
    smallTargets: await page.evaluate(() => [...document.querySelectorAll('button, summary, .then-now a')].map((el) => [el.innerText.slice(0, 30), Math.round(el.getBoundingClientRect().height)]).filter(([, h]) => h < 24)) };
  await page.setViewportSize({ width: 320, height: 640 }); facts.overflow320 = await overflow();
  await page.setViewportSize({ width: 375, height: 812 }); await page.goto(base); await idle(); await shot('05-keyless-mobile');
  facts.externalRequests = external;
} finally {
  await browser?.close(); for (const child of children) child.kill();
  await sleep(500); rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}
const text = JSON.stringify(facts, null, 1); console.log(text); if (output) writeFileSync(output, text + '\n', { flag: 'wx' });
