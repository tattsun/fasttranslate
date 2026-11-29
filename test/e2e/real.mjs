// Live check against the real Anthropic API (spends a few cents of tokens).
//   FT_ANTHROPIC_KEY=sk-ant-... npm run test:real
// The key is read from the environment only; it is never written to disk by this script.
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { startServer } from './server.mjs';

const KEY = process.env.FT_ANTHROPIC_KEY;
if (!KEY) {
  console.error('Set FT_ANTHROPIC_KEY to run the live test.');
  process.exit(2);
}
const MODEL = process.env.FT_MODEL || 'claude-haiku-5-5';
const CONCURRENCY = Number(process.env.FT_CONCURRENCY) || 6;
// A Chromium binary given explicitly, else Playwright's own full Chromium (`npx playwright-core install chromium`).
const CHROME = process.env.CHROMIUM;
const EXT = path.resolve('dist-test');
const ART = path.resolve('test/e2e/artifacts');
const ORIGIN = 'http://127.0.0.1:8787';
await mkdir(ART, { recursive: true });

const { server } = await startServer();
const ctx = await chromium.launchPersistentContext('', {
  // Extensions need full Chromium in new-headless mode (not the headless shell).
  ...(CHROME ? { executablePath: CHROME } : { channel: 'chromium' }),
  headless: true,
  env: { ...process.env, LANGUAGE: 'ja' },
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--lang=ja'],
  locale: 'ja-JP',
  viewport: { width: 1000, height: 820 },
});

try {
  const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent('serviceworker'));
  const extId = new URL(sw.url()).host;
  const options = await ctx.newPage();
  await options.goto(`chrome-extension://${extId}/options.html`);
  const card = options.locator('.card[data-provider=anthropic]');
  await card.locator('input.key').fill(KEY);
  await card.locator('button.save').click();
  await card.locator('.badge.set').waitFor();
  await sw.evaluate(async ([model, c]) => {
    const { settings } = await chrome.storage.local.get('settings');
    await chrome.storage.local.set({ settings: { ...settings, targetLang: 'ja', displayMode: 'replace', concurrency: c, models: { ...settings.models, anthropic: model } } });
  }, [MODEL, CONCURRENCY]);

  await card.locator('button.test').click();
  await card.locator('.result.ok, .result.err').waitFor({ timeout: 30_000 });
  const testResult = await card.locator('.result').textContent();
  console.log(`test button (${MODEL}): ${testResult}`);
  assert.ok(await card.locator('.result.ok').count(), 'API test failed');
  await options.close();

  const page = await ctx.newPage();
  await page.goto(`${ORIGIN}/article.html`);
  const linkHref = await page.locator('article p a').first().getAttribute('href');
  const tabId = await sw.evaluate(async (o) => (await chrome.tabs.query({ url: `${o}/*` }))[0].id, ORIGIN);

  const t0 = Date.now();
  await sw.evaluate((id) => globalThis.__ft.runOnTab(id, { t: 'toggle' }), tabId);
  const ja = /[぀-ヿ]/;
  await page.waitForFunction((src) => [...document.querySelectorAll('h1, article p')].some((e) => new RegExp(src).test(e.textContent)), ja.source, { timeout: 30_000 });
  const first = Date.now() - t0;
  // Everything in (or just around) the viewport: wait until the extension reports nothing pending.
  const status = () => sw.evaluate((id) => chrome.tabs.sendMessage(id, { t: 'status' }), tabId);
  let st;
  for (;;) {
    st = await status();
    if (st.total > 0 && st.pending === 0) break;
    if (Date.now() - t0 > 60_000) throw new Error('timeout: ' + JSON.stringify(st));
    await page.waitForTimeout(25);
  }
  const viewport = Date.now() - t0;
  console.log(`status: ${JSON.stringify(st)}`);
  const leftovers = await page.evaluate(() =>
    [...document.querySelectorAll('h1, h2, article p, li, td, th, nav a, blockquote')]
      .filter((e) => { const r = e.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; })
      .map((e) => e.textContent.replace(/\s+/g, ' ').trim())
      .filter((t) => /[A-Za-z]{4,}/.test(t) && !/[\u3040-\u30ff\u4e00-\u9fff]/.test(t)),
  );
  console.log(`visible items without Japanese: ${JSON.stringify(leftovers)}`);
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${ART}/real-translated.png` });

  const sample = await page.evaluate(() =>
    [...document.querySelectorAll('h1, article > p, h2, li')].slice(0, 8).map((e) => e.textContent.replace(/\s+/g, ' ').trim()),
  );
  console.log('\n--- translated (first items) ---\n' + sample.join('\n'));

  // Structure checks on real model output.
  assert.equal(await page.locator('article p a').first().getAttribute('href'), linkHref, 'link href preserved');
  assert.equal(await page.locator('pre').textContent(), '// bad: read, write, read, write…\nfor (const el of items) el.style.height = el.offsetHeight + 10 + \'px\';');
  const codes = await page.locator('article code').allTextContents();
  assert.ok(codes.includes('import()') && codes.includes('offsetHeight'), 'inline code untouched');
  const linkText = await page.locator('article p a[href^="https://developer.chrome.com"]').textContent();
  console.log(`\nlink text after translation: ${linkText}`);

  // Scroll to the bottom: lazily translated.
  const t1 = Date.now();
  await page.locator('footer').scrollIntoViewIfNeeded();
  try {
    await page.waitForFunction((src) => new RegExp(src).test(document.querySelector('footer p').textContent), ja.source, { timeout: 20_000 });
  } catch (e) {
    console.log('lazy status:', JSON.stringify(await status()), '\nfooter:', await page.locator('footer p').textContent());
    console.log('section 5:', await page.locator('article p').nth(-2).textContent());
    throw e;
  }
  const lazy = Date.now() - t1;
  await page.screenshot({ path: `${ART}/real-bottom.png` });

  // Revisit: cache.
  // Reload restores the scroll position asynchronously; the h1 must be on screen for this check.
  await page.evaluate(() => (history.scrollRestoration = 'manual'));
  await page.reload();
  await page.evaluate(() => scrollTo(0, 0));
  const t2 = Date.now();
  await sw.evaluate((id) => globalThis.__ft.runOnTab(id, { t: 'toggle' }), tabId);
  try {
    await page.waitForFunction((src) => new RegExp(src).test(document.querySelector('h1').textContent), ja.source, { timeout: 15_000 });
  } catch (e) {
    console.log('revisit status:', JSON.stringify(await status()), 'scrollY:', await page.evaluate(() => scrollY));
    throw e;
  }
  const cached = Date.now() - t2;

  console.log(`\nfirst translated text on screen: ${first} ms`);
  console.log(`whole viewport translated:      ${viewport} ms`);
  console.log(`below-the-fold after scrolling: ${lazy} ms`);
  console.log(`revisit (cache):                ${cached} ms`);
} finally {
  await ctx.close();
  server.close();
}
