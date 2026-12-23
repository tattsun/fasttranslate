// End-to-end test: loads dist-test/ into Chromium, configures a key through the
// options page, and translates the fixture page through the mock API.
//   npm run test:e2e
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { MOCK_KEY, startServer } from './server.mjs';

// A Chromium binary given explicitly, else Playwright's own full Chromium (`npx playwright-core install chromium`).
const CHROME = process.env.CHROMIUM;
const EXT = path.resolve('dist-test');
const ART = path.resolve('test/e2e/artifacts');
const ORIGIN = 'http://127.0.0.1:8787';
await mkdir(ART, { recursive: true });

const { server, stats } = await startServer();
const ctx = await chromium.launchPersistentContext('', {
  // Extensions need full Chromium in new-headless mode (not the headless shell).
  ...(CHROME ? { executablePath: CHROME } : { channel: 'chromium' }),
  headless: true,
  env: { ...process.env, LANGUAGE: 'ja' },
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--lang=ja'],
  locale: 'ja-JP',
  viewport: { width: 1000, height: 760 },
});

const results = [];
async function step(name, fn) {
  const t = Date.now();
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`  ✓ ${name} (${Date.now() - t} ms)`);
  } catch (e) {
    results.push({ name, ok: false });
    console.log(`  ✗ ${name}\n      ${String(e?.message ?? e).split('\n').join('\n      ')}`);
  }
}
const text = (page, sel) => page.locator(sel).evaluate((e) => e.textContent);
const html = (page, sel) => page.locator(sel).evaluate((e) => e.innerHTML);
const pageRequests = () => stats.anthropic.filter((r) => String(r.body.system).includes('JSON Lines'));
const sentLines = () => pageRequests().flatMap((r) => r.body.messages[0].content.split('\n').map((l) => JSON.parse(l)));
const sentTexts = () => sentLines().map((l) => l.t);

try {
  const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent('serviceworker'));
  const extId = new URL(sw.url()).host;
  const setSettings = (patch) =>
    sw.evaluate(async (p) => {
      const { settings } = await chrome.storage.local.get('settings');
      await chrome.storage.local.set({ settings: { ...settings, ...p } });
    }, patch);
  const runOnTab = (tabId, msg) => sw.evaluate(([id, m]) => globalThis.__ft.runOnTab(id, m), [tabId, msg]);

  console.log(`extension ${extId}`);

  await step('a fresh install opens the settings page', async () => {
    const url = `chrome-extension://${extId}/options.html`;
    const deadline = Date.now() + 5000;
    let opened;
    while (!(opened = ctx.pages().find((p) => p.url() === url))) {
      if (Date.now() > deadline) throw new Error(`not opened; tabs: ${ctx.pages().map((p) => p.url()).join(', ')}`);
      await new Promise((r) => setTimeout(r, 50));
    }
    await opened.locator('.card[data-provider=anthropic]').waitFor();
    await opened.close();
  });

  const options = await ctx.newPage();
  await options.goto(`chrome-extension://${extId}/options.html`);

  await step('manifest loads without errors and options page renders', async () => {
    await options.locator('.card[data-provider=anthropic]').waitFor();
    assert.equal(await options.title(), 'FastTranslate 設定');
  });

  await step('rejects a key for the wrong provider', async () => {
    const card = options.locator('.card[data-provider=openai]');
    await card.locator('input.key').fill(MOCK_KEY);
    await card.locator('button.save').click();
    await card.locator('.result.err').waitFor();
  });

  await step('saves the API key encrypted (never stored or shown in plaintext)', async () => {
    const card = options.locator('.card[data-provider=anthropic]');
    await card.locator('input.key').fill(MOCK_KEY);
    await card.locator('button.save').click();
    await card.locator('.badge.set').waitFor();
    assert.equal(await card.locator('input.key').inputValue(), '', 'input cleared after save');
    assert.match(await card.locator('.badge').textContent(), new RegExp(MOCK_KEY.slice(-4)));
    const dump = await sw.evaluate(async () =>
      JSON.stringify({ local: await chrome.storage.local.get(null), session: await chrome.storage.session.get(null) }),
    );
    assert.ok(!dump.includes(MOCK_KEY), 'key must not appear in storage in plaintext');
    assert.ok(!dump.includes(MOCK_KEY.slice(8, 30)), 'no key fragments in storage');
    assert.ok(dump.includes('"ct"'), 'ciphertext stored');
    assert.ok(!(await options.content()).includes(MOCK_KEY), 'key not in options page DOM');
  });

  await step('"Test" button round-trips through the API', async () => {
    const card = options.locator('.card[data-provider=anthropic]');
    await card.locator('button.test').click();
    await card.locator('.result.ok').waitFor();
    const req = stats.anthropic.at(-1);
    assert.equal(req.headers['anthropic-dangerous-direct-browser-access'], 'true');
    assert.equal(req.body.model, 'claude-haiku-5-5');
    assert.deepEqual(req.body.thinking, { type: 'disabled' });
    assert.deepEqual(req.body.output_config, { effort: 'low' });
    assert.equal(req.body.stream, true);
    assert.equal(req.body.temperature, undefined);
  });
  await options.screenshot({ path: `${ART}/options.png`, fullPage: true });

  await setSettings({ targetLang: 'ja', displayMode: 'replace' });
  const page = await ctx.newPage();
  await page.goto(`${ORIGIN}/page.html`);
  const originals = await page.evaluate(() => {
    window.__link = document.getElementById('link');
    const o = {};
    for (const id of ['p1', 'nav', 'mismatch', 'order', 'title', 'ja', 'pre', 'nt']) o[id] = document.getElementById(id).innerHTML;
    return o;
  });
  const tabId = await sw.evaluate(async (origin) => (await chrome.tabs.query({ url: `${origin}/*` }))[0].id, ORIGIN);

  let firstPaint = 0;
  await step('translates visible content, streaming the first segment quickly', async () => {
    const t0 = Date.now();
    await runOnTab(tabId, { t: 'toggle' });
    await page.waitForFunction(() => document.getElementById('title').textContent.startsWith('JA('), null, { timeout: 5000 });
    firstPaint = Date.now() - t0;
    await page.waitForFunction(() => document.getElementById('p1').textContent.startsWith('JA('), null, { timeout: 5000 });
  });

  await step('keeps links and formatting: same <a> element, same href, code untouched', async () => {
    assert.equal(await text(page, '#p1'), 'JA(Read the docs before you run npm install.)');
    assert.ok(await page.evaluate(() => document.getElementById('link') === window.__link), 'link node identity preserved');
    assert.equal(await page.locator('#link').getAttribute('href'), 'https://example.com/docs');
    assert.equal(await text(page, '#link b'), 'docs');
    assert.equal(await text(page, '#p1 code'), 'npm install');
    assert.ok(sentTexts().includes('Read <g0>the <g1>docs</g1></g0> before you run <x2/>.'));
  });

  await step('menus translated item by item', async () => {
    await page.waitForFunction(() => document.querySelector('#nav li a').textContent === 'JA(Home)');
  });

  await step('never reads Japanese text, inputs, textarea, <pre> or translate="no"', async () => {
    const all = sentTexts().join('\n');
    for (const s of ['日本語', 'Do not translate', 'Nor this', 'greeting', 'BrandName']) assert.ok(!all.includes(s), `sent: ${s}`);
    assert.equal(await page.locator('#inp').inputValue(), 'Do not translate this input');
    assert.equal(await html(page, '#pre'), originals.pre);
    assert.equal(await html(page, '#nt'), originals.nt);
    assert.equal(await html(page, '#ja'), originals.ja);
  });

  await step('identical strings on a page are requested once', async () => {
    await page.waitForFunction(() => document.getElementById('dup2').textContent === 'JA(Reply)');
    assert.equal(await text(page, '#dup1'), 'JA(Reply)');
    assert.equal(sentTexts().filter((t) => t === 'Reply').length, 1);
  });

  await step('titles are sent as such, and share a translation with list items but not with running text', async () => {
    await page.waitForFunction(() => ['khead', 'kitem', 'ktext'].every((id) => document.getElementById(id).textContent === 'JA(Fetching data)'), null, { timeout: 5000 });
    const kinds = sentLines().filter((l) => l.t === 'Fetching data').map((l) => l.k);
    assert.equal(kinds.length, 2);
    assert.deepEqual(kinds.filter(Boolean).map((k) => ['heading', 'phrase'].includes(k)), [true]);
    for (const r of pageRequests()) assert.equal(r.body.system.includes('"k", when present'), r.body.messages[0].content.includes('"k":'));
  });

  await step('requests hold the texts and a fixed label at most: no page title, no URL', async () => {
    for (const l of sentLines()) {
      assert.deepEqual(Object.keys(l).filter((k) => !['i', 'k', 't'].includes(k)), []);
      assert.ok([undefined, 'heading', 'table header', 'term', 'caption', 'phrase'].includes(l.k), l.k);
    }
    const all = stats.anthropic.map((r) => JSON.stringify(r.body)).join('\n');
    for (const s of [await page.evaluate(() => document.title), new URL(ORIGIN).host, 'page.html', 'example.com']) assert.ok(!all.includes(s), `sent: ${s}`);
  });

  await step('broken markup in a response is re-requested once (bypassing the cache)', async () => {
    await page.waitForFunction(() => document.getElementById('mismatch').textContent === 'JA(Click DROP-TAGS here to continue.)', null, { timeout: 5000 });
    assert.equal(sentTexts().filter((t) => t.includes('DROP-TAGS')).length, 2);
    assert.equal(await page.locator('#mlink').getAttribute('href'), '#');
  });

  await step('links and code move to where the translation has them, still work, and are not translated again', async () => {
    const swapped = 'JA(SWAP Counter with useState today.)';
    await page.waitForFunction((t) => document.getElementById('order').textContent === t, swapped, { timeout: 5000 });
    assert.equal(await html(page, '#order'), 'JA(SWAP <a id="olink" href="#feed">Counter</a> with <code>useState</code> today.)');
    await page.locator('#olink').click();
    assert.equal(new URL(page.url()).hash, '#feed');
    await page.evaluate(() => scrollTo(0, 0));
    // Our own moves must not look like page changes, which would be re-translated after 430 ms.
    await page.waitForTimeout(900);
    assert.equal(await text(page, '#order'), swapped);
    assert.equal(sentTexts().filter((t) => t.includes('SWAP')).length, 1);
  });

  await step('a page that re-renders around moved elements keeps its content and gets it translated', async () => {
    // What a framework does with its references: insert before a node it knows, then remove one.
    await page.evaluate(() => {
      const p = document.getElementById('order');
      window.__link2 = document.getElementById('olink');
      const strong = Object.assign(document.createElement('b'), { id: 'added', textContent: 'big' });
      p.insertBefore(strong, window.__link2);
    });
    await page.waitForFunction(() => document.getElementById('order').textContent === 'JA(SWAP Counter with biguseState today.)', null, { timeout: 5000 });
    await page.evaluate(() => {
      document.getElementById('added').remove();
    });
    await page.waitForFunction(() => document.getElementById('order').textContent === 'JA(SWAP Counter with useState today.)', null, { timeout: 5000 });
    assert.ok(await page.evaluate(() => document.getElementById('olink') === window.__link2), 'link node identity preserved');
  });

  await step('content below the fold is not sent until scrolled near', async () => {
    assert.ok(!sentTexts().some((t) => t.includes('far below')), 'far paragraph sent too early');
    await page.locator('#far').scrollIntoViewIfNeeded();
    await page.waitForFunction(() => document.getElementById('far').textContent.startsWith('JA('), null, { timeout: 5000 });
    await page.evaluate(() => scrollTo(0, 0));
  });

  await step('page updates are re-translated (text change, node replacement, appended content)', async () => {
    await page.evaluate(() => {
      document.getElementById('counter').firstChild.data = 'You now have ';
    });
    await page.waitForFunction(() => document.getElementById('counter').textContent === 'JA(You now have 3 new messages)', null, { timeout: 5000 });
    await page.evaluate(() => document.getElementById('dup1').replaceChildren('Thanks for the reply'));
    await page.waitForFunction(() => document.getElementById('dup1').textContent === 'JA(Thanks for the reply)', null, { timeout: 5000 });
    await page.evaluate(() => {
      const p = document.createElement('p');
      p.id = 'new';
      p.textContent = 'A freshly streamed chat message';
      document.getElementById('feed').append(p);
    });
    await page.waitForFunction(() => document.getElementById('new')?.textContent === 'JA(A freshly streamed chat message)', null, { timeout: 5000 });
  });

  await step('text streaming into a paragraph (chat UI) is translated once it settles, not per token', async () => {
    const words = 'The assistant is streaming this answer one word at a time to the page'.split(' ');
    await page.evaluate(async (ws) => {
      const p = document.createElement('p');
      p.id = 'stream';
      const t = document.createTextNode(ws[0]);
      p.append(t);
      document.getElementById('feed').append(p);
      for (const w of ws.slice(1)) {
        await new Promise((r) => setTimeout(r, 40));
        t.data += ' ' + w;
      }
    }, words);
    const final = words.join(' ');
    await page.waitForFunction((f) => document.getElementById('stream').textContent === `JA(${f})`, final, { timeout: 5000 });
    const calls = sentTexts().filter((t) => t.startsWith('The assistant')).length;
    assert.ok(calls <= 2, `expected at most 2 requests for the streamed paragraph, got ${calls}`);
  });

  await step('page scripts cannot reach the extension', async () => {
    const reach = await page.evaluate(() => typeof globalThis.chrome?.runtime?.sendMessage);
    assert.equal(reach, 'undefined');
  });

  await page.screenshot({ path: `${ART}/translated.png` });
  const popup = await ctx.newPage();
  await popup.setViewportSize({ width: 320, height: 420 });
  await popup.goto(`chrome-extension://${extId}/popup.html?tab=${tabId}`);
  await popup.locator('#toggle.active').waitFor({ timeout: 3000 }).catch(() => {});
  await popup.waitForTimeout(500); // let the progress bar animation settle
  await popup.screenshot({ path: `${ART}/popup.png` });
  await popup.close();

  await step('usage is counted on the device and shown in the popup and settings', async () => {
    const month = async () => {
      const { usage } = await sw.evaluate(() => chrome.storage.local.get('usage'));
      return usage && Object.values(usage.months)[0];
    };
    // Counters reach storage about a second after the last request.
    const deadline = Date.now() + 5000;
    let m = await month();
    while (m?.models['anthropic|claude-haiku-5-5']?.req !== stats.anthropic.length && Date.now() < deadline) {
      await page.waitForTimeout(200);
      m = await month();
    }
    const u = m?.models['anthropic|claude-haiku-5-5'];
    assert.equal(u?.req, stats.anthropic.length, 'one count per completed API request');
    assert.equal(u.in, 10 * u.req, 'input tokens as reported by the API');
    assert.ok(u.out > 0);
    assert.ok(m.translated > 0);
    const dump = JSON.stringify(m);
    assert.ok(!dump.includes('127.0.0.1') && !dump.includes('Read'), 'no URLs or page text in usage data');

    const p = await ctx.newPage();
    await p.goto(`chrome-extension://${extId}/popup.html?tab=${tabId}`);
    await p.locator('#usage:not([hidden])').waitFor({ timeout: 3000 });
    assert.match(await p.locator('#usage').textContent(), /^今月 ≈ (<)?\$0\.\d\d$/);
    await p.close();

    await options.locator('#usageRows tr').first().waitFor({ timeout: 3000 });
    assert.match(await options.locator('#usageRows tr td').first().textContent(), /claude-haiku-5-5/);
    assert.ok(await options.locator('#usageEmpty').isHidden());
    await options.locator('#usage').screenshot({ path: `${ART}/options-usage.png` });
  });

  await step('"show original" restores the exact original DOM', async () => {
    await runOnTab(tabId, { t: 'toggle' });
    for (const id of ['p1', 'nav', 'mismatch', 'order', 'title']) assert.equal(await html(page, `#${id}`), originals[id], `#${id} restored`);
    assert.equal(await page.locator('ft-trans').count(), 0);
  });

  await step('re-translating the page is served from cache (no new API calls)', async () => {
    const before = pageRequests().length;
    await runOnTab(tabId, { t: 'toggle' });
    await page.waitForFunction(() => document.getElementById('p1').textContent.startsWith('JA('), null, { timeout: 5000 });
    await page.waitForTimeout(300);
    assert.equal(pageRequests().length, before);
    await runOnTab(tabId, { t: 'toggle' });
  });

  await step('cache survives a page reload', async () => {
    await page.reload();
    const before = pageRequests().length;
    const t0 = Date.now();
    await runOnTab(tabId, { t: 'toggle' });
    await page.waitForFunction(() => document.getElementById('p1').textContent.startsWith('JA('), null, { timeout: 5000 });
    console.log(`      cached first paint: ${Date.now() - t0} ms`);
    assert.equal(pageRequests().length, before);
    await runOnTab(tabId, { t: 'stop' });
  });

  await step('glossary terms reach the prompt and only text containing them is re-translated', async () => {
    await options.locator('#glossary').fill('docs = DOCS-TERM\nKubernetes');
    await options.locator('#saveStyle').click();
    await options.locator('#styleResult.ok').waitFor();
    assert.match(await options.locator('#styleResult').textContent(), /2/);
    await page.evaluate(() => scrollTo(0, 0));
    const before = pageRequests().length;
    await runOnTab(tabId, { t: 'start' });
    await page.waitForFunction(() => document.getElementById('title').textContent.startsWith('JA('), null, { timeout: 5000 });
    await page.waitForFunction(() => document.getElementById('p1').textContent.startsWith('JA('), null, { timeout: 5000 });
    await page.waitForTimeout(400);
    const fresh = pageRequests().slice(before);
    const sent = fresh.flatMap((r) => r.body.messages[0].content.split('\n').map((l) => JSON.parse(l).t));
    assert.deepEqual(sent, ['Read <g0>the <g1>docs</g1></g0> before you run <x2/>.'], 'everything else comes from the cache');
    assert.ok(fresh[0].body.system.includes('"docs" → "DOCS-TERM"'));
    assert.ok(!fresh[0].body.system.includes('Kubernetes'), 'terms absent from the text are not sent');
  });

  await step('custom instructions re-translate an open page when saved', async () => {
    const before = pageRequests().length;
    await options.locator('#instructions').fill('Keep it short.');
    await options.locator('#saveStyle').click();
    const deadline = Date.now() + 5000;
    while (!pageRequests().slice(before).some((r) => r.body.system.includes('Keep it short.')) && Date.now() < deadline) await page.waitForTimeout(50);
    assert.ok(pageRequests().slice(before).some((r) => r.body.system.includes('Additional instructions:\nKeep it short.')));
    await options.locator('#style').screenshot({ path: `${ART}/options-style.png` });
    await runOnTab(tabId, { t: 'stop' });
    await options.locator('#instructions').fill('');
    await options.locator('#glossary').fill('');
    await options.locator('#saveStyle').click();
    await options.locator('#saveStyle:disabled').waitFor();
  });

  await step('Japanese sentence style is pinned in every request, and changing it re-translates an open page', async () => {
    assert.ok(pageRequests().every((r) => r.body.system.includes('です/ます')), 'polite style by default');
    await options.locator('#registerItem:not([hidden])').waitFor({ timeout: 3000 });
    assert.equal(await options.locator('#registerLabel').textContent(), '文体（日本語）');
    assert.equal(await options.locator('#register').inputValue(), 'polite');

    await runOnTab(tabId, { t: 'start' });
    await page.waitForFunction(() => document.getElementById('p1').textContent.startsWith('JA('), null, { timeout: 5000 });
    const before = pageRequests().length;
    await options.locator('#register').selectOption('plain');
    const deadline = Date.now() + 5000;
    while (!pageRequests().slice(before).length && Date.now() < deadline) await page.waitForTimeout(50);
    const fresh = pageRequests().slice(before);
    assert.ok(fresh.length > 0, 'the open page was re-translated (cached polite translations not reused)');
    assert.ok(fresh.every((r) => r.body.system.includes('だ/である') && !r.body.system.includes('です/ます')));
    await options.locator('#registerItem').screenshot({ path: `${ART}/options-register.png` });
    await runOnTab(tabId, { t: 'stop' });

    await setSettings({ targetLang: 'fr' });
    await options.locator('#registerItem[hidden]').waitFor({ state: 'attached', timeout: 3000 });
    await setSettings({ targetLang: 'ja', registers: {} });
    await options.locator('#registerItem:not([hidden])').waitFor({ timeout: 3000 });
    assert.equal(await options.locator('#register').inputValue(), 'polite');
  });

  await step('bilingual mode shows the translation under the original', async () => {
    await setSettings({ displayMode: 'bilingual' });
    await runOnTab(tabId, { t: 'start' });
    await page.locator('#p1 ft-trans').waitFor({ timeout: 5000 });
    assert.equal(await text(page, '#p1 ft-trans'), 'JA(Read the docs before you run npm install.)');
    assert.ok((await text(page, '#p1')).startsWith('Read the docs before you run npm install.'));
    await page.locator('#order ft-trans').waitFor({ timeout: 5000 });
    assert.equal(await html(page, '#order'), `${originals.order}<ft-trans lang="ja" translate="no" data-mode="block">JA(SWAP Counter with useState today.)</ft-trans>`);
    await page.screenshot({ path: `${ART}/bilingual.png` });
    await runOnTab(tabId, { t: 'stop' });
    assert.equal(await page.locator('ft-trans').count(), 0);
    await setSettings({ displayMode: 'replace' });
  });

  await step('selected text is translated in a popup', async () => {
    await page.evaluate(() => {
      const r = document.createRange();
      r.selectNodeContents(document.getElementById('title'));
      const s = getSelection();
      s.removeAllRanges();
      s.addRange(r);
    });
    const before = stats.anthropic.length;
    await runOnTab(tabId, { t: 'selection' });
    const deadline = Date.now() + 5000;
    while (stats.anthropic.length === before && Date.now() < deadline) await page.waitForTimeout(50);
    const req = stats.anthropic.at(-1);
    assert.equal(req.body.messages[0].content, 'Fast translation, right in your browser');
    assert.ok(req.body.system.includes('Output only the translation'));
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${ART}/selection.png` });
  });

  await step('the selection popup stays on screen and off the selection as the translation grows', async () => {
    const source = 'Every route maps to a permission check, and anything unmapped is denied. '.repeat(8).trim();
    // The popup lives in a closed shadow root, so read it through CDP (which pierces it).
    const cdp = await ctx.newCDPSession(page);
    const popup = async () => {
      const { root } = await cdp.send('DOM.getDocument', { depth: -1, pierce: true });
      const find = (n) => {
        const a = n.attributes ?? [];
        for (let i = 0; i < a.length; i += 2) if (a[i] === 'class' && a[i + 1] === 'pop') return n;
        for (const c of [...(n.children ?? []), ...(n.shadowRoots ?? [])]) {
          const f = find(c);
          if (f) return f;
        }
        return null;
      };
      const node = find(root);
      if (!node) return null;
      const { model } = await cdp.send('DOM.getBoxModel', { nodeId: node.nodeId });
      const { outerHTML } = await cdp.send('DOM.getOuterHTML', { nodeId: node.nodeId });
      const ys = model.border.filter((_, i) => i % 2 === 1);
      return { top: Math.min(...ys), bottom: Math.max(...ys), html: outerHTML };
    };
    /** Selects `source` laid out with `css`, translates it and returns the popup box once complete. */
    const translateAt = async (name, css) => {
      const { sel, vh } = await page.evaluate(
        ([t, css]) => {
          document.getElementById('sel-box')?.remove();
          const p = document.createElement('p');
          p.id = 'sel-box';
          p.setAttribute('translate', 'no');
          p.style.cssText = `position:fixed;margin:0;background:#fff;${css}`;
          p.textContent = t;
          document.body.append(p);
          const r = document.createRange();
          r.selectNodeContents(p);
          getSelection().removeAllRanges();
          getSelection().addRange(r);
          const { top, bottom } = r.getBoundingClientRect();
          return { sel: { top, bottom }, vh: innerHeight };
        },
        [source, css],
      );
      await runOnTab(tabId, { t: 'selection' });
      let box = null;
      const deadline = Date.now() + 5000;
      while (!box?.html.includes('denied.)') && Date.now() < deadline) {
        await page.waitForTimeout(100);
        box = await popup();
      }
      assert.ok(box?.html.includes('denied.)'), `${name}: the whole translation streamed in`);
      assert.ok(box.top >= 0 && box.bottom <= vh, `${name}: popup ${box.top}–${box.bottom} fits the ${vh}px viewport`);
      await page.screenshot({ path: `${ART}/selection-${name}.png` });
      return { box, sel, vh };
    };

    // Near the bottom: opens above the selection and grows upward.
    const low = await translateAt('bottom', 'left:20px;right:20px;bottom:24px;font:14px/1.5 sans-serif');
    assert.ok(low.box.bottom <= low.sel.top, 'bottom: popup sits above the selection');

    // A tall selection with too little room for a full popup on either side: capped below it.
    const tall = await translateAt('tall', 'left:20px;top:60px;width:300px;font:14px/2.4 sans-serif');
    assert.ok(tall.sel.top < 360 && tall.vh - tall.sel.bottom < 360, `tall: selection ${tall.sel.top}–${tall.sel.bottom} leaves no full-size room`);
    assert.ok(tall.box.top >= tall.sel.bottom, 'tall: popup sits below the selection');

    await cdp.detach();
    await page.keyboard.press('Escape');
    await page.evaluate(() => document.getElementById('sel-box').remove());
  });

  // The in-page UI lives in a closed shadow root; CDP pierces it.
  const cdp = await ctx.newCDPSession(page);
  /** First in-page node matching `test`: its HTML and the center of its box. */
  const uiNode = async (test) => {
    const { root } = await cdp.send('DOM.getDocument', { depth: -1, pierce: true });
    const find = (n) => {
      if (test(n)) return n;
      for (const c of [...(n.children ?? []), ...(n.shadowRoots ?? [])]) {
        const f = find(c);
        if (f) return f;
      }
      return null;
    };
    const node = find(root);
    if (!node) return null;
    const { outerHTML } = await cdp.send('DOM.getOuterHTML', { nodeId: node.nodeId });
    const box = await cdp.send('DOM.getBoxModel', { nodeId: node.nodeId }).catch(() => null);
    const q = box?.model.content;
    return { html: outerHTML, center: q && { x: (q[0] + q[4]) / 2, y: (q[1] + q[5]) / 2 } };
  };
  const hasClass = (cls) => (n) => {
    const a = n.attributes ?? [];
    for (let i = 0; i < a.length; i += 2) if (a[i] === 'class' && a[i + 1].split(' ').includes(cls)) return true;
    return false;
  };
  const until = async (what, fn, ms = 5000) => {
    const deadline = Date.now() + ms;
    for (;;) {
      const v = await fn();
      if (v) return v;
      if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
      await page.waitForTimeout(50);
    }
  };
  const lastSelectionRequest = () => stats.anthropic.filter((r) => String(r.body.system).includes('Output only the translation')).at(-1);

  await step('Alt+Shift+S replaces the selected text in place: only the selection, links kept, "Original" undoes it', async () => {
    const cmd = (await sw.evaluate(() => chrome.commands.getAll())).find((c) => c.name === 'translate-selection-replace');
    assert.equal(cmd?.shortcut, 'Alt+Shift+S');
    await page.evaluate(() => {
      scrollTo(0, 0);
      window.__link = document.getElementById('link'); // the page was reloaded since it was first recorded
      const p = document.getElementById('p1');
      const r = document.createRange();
      r.setStart(p.firstChild, 0); // "Read "
      r.setEnd(p.childNodes[2], ' before'.length); // " before you run "
      getSelection().removeAllRanges();
      getSelection().addRange(r);
    });
    const before = pageRequests().length;
    await runOnTab(tabId, { t: 'selection', replace: true });
    await page.waitForFunction(() => document.getElementById('p1').textContent.startsWith('JA('), null, { timeout: 5000 });
    assert.deepEqual(
      pageRequests().slice(before).flatMap((r) => r.body.messages[0].content.split('\n').map((l) => JSON.parse(l).t)),
      ['Read <g0>the <g1>docs</g1></g0> before'],
      'sent through the page pipeline, with markers',
    );
    assert.equal(await text(page, '#p1'), 'JA(Read the docs before) you run npm install.');
    assert.ok(await page.evaluate(() => document.getElementById('link') === window.__link), 'link node identity preserved');
    assert.equal(await page.locator('#link').getAttribute('href'), 'https://example.com/docs');
    assert.equal(await text(page, '#link b'), 'docs');
    assert.equal(await page.evaluate(() => getSelection().rangeCount), 0, 'the stale selection is cleared');

    const pill = await until('the "replaced" badge', () => uiNode((n) => hasClass('pill')(n) && !hasClass('hidden')(n)));
    assert.ok(pill.html.includes('訳文に置き換えました'), pill.html);
    await page.screenshot({ path: `${ART}/replace-selection.png` });
    await page.waitForTimeout(300); // badge fade-in
    const undo = await uiNode((n) => n.nodeName === 'BUTTON' && (n.children ?? []).some((c) => c.nodeValue === '原文'));
    await page.mouse.click(undo.center.x, undo.center.y);
    await page.waitForFunction((o) => document.getElementById('p1').innerHTML === o, originals.p1, { timeout: 2000 });
  });

  await step('replacing part of a paragraph moves only what is selected, and undoes it exactly', async () => {
    await page.evaluate(() => {
      const p = document.getElementById('order');
      const r = document.createRange();
      r.setStart(p.firstChild, 0);
      r.setEnd(p.lastChild, 0);
      getSelection().removeAllRanges();
      getSelection().addRange(r);
    });
    await runOnTab(tabId, { t: 'selection', replace: true });
    await page.waitForFunction(() => document.getElementById('order').textContent === 'JA(SWAP Counter with useState) today.', null, { timeout: 5000 });
    await until('the "replaced" badge', () => uiNode((n) => hasClass('pill')(n) && !hasClass('hidden')(n)).then((p) => p?.html.includes('訳文に置き換えました')));
    await page.waitForTimeout(300); // badge fade-in
    const undo = await uiNode((n) => n.nodeName === 'BUTTON' && (n.children ?? []).some((c) => c.nodeValue === '原文'));
    await page.mouse.click(undo.center.x, undo.center.y);
    await page.waitForFunction((o) => document.getElementById('order').innerHTML === o, originals.order, { timeout: 2000 });
  });

  await step('in a text field the translation is typed over the selection (undoable with Ctrl+Z)', async () => {
    await page.evaluate(() => {
      const ta = document.getElementById('ta');
      window.__inputs = 0;
      ta.addEventListener('input', () => window.__inputs++);
      ta.focus();
      ta.setSelectionRange(4, 8); // "this"
    });
    await runOnTab(tabId, { t: 'selection', replace: true });
    await page.waitForFunction(() => document.getElementById('ta').value === 'Nor JA(this) textarea', null, { timeout: 5000 });
    assert.equal(lastSelectionRequest().body.messages[0].content, 'this');
    assert.ok(await page.evaluate(() => window.__inputs > 0), 'the page saw an input event');
    await page.keyboard.press('Control+z');
    assert.equal(await page.locator('#ta').inputValue(), 'Nor this textarea');
  });

  await step('in an editable area the translation is typed over the selection', async () => {
    await page.evaluate(() => {
      const ce = document.createElement('div');
      ce.id = 'ce';
      ce.contentEditable = 'true';
      ce.innerHTML = '<p>Draft one.</p><p>Draft two.</p><p>Keep me.</p>';
      document.getElementById('feed').append(ce);
      ce.focus();
      const r = document.createRange();
      r.setStart(ce.children[0].firstChild, 0);
      r.setEnd(ce.children[1].firstChild, 'Draft two.'.length);
      getSelection().removeAllRanges();
      getSelection().addRange(r);
    });
    await runOnTab(tabId, { t: 'selection', replace: true });
    await page.waitForFunction(() => document.getElementById('ce').textContent.includes('JA('), null, { timeout: 5000 });
    assert.match(lastSelectionRequest().body.messages[0].content, /^Draft one\.\n+Draft two\.$/, 'paragraph breaks are sent');
    const after = await page.evaluate(() => document.getElementById('ce').innerText.replace(/\s+/g, ' ').trim());
    assert.equal(after, 'JA(Draft one. Draft two.) Keep me.');
    await page.evaluate(() => document.getElementById('ce').remove());
  });

  await step('where nothing can be replaced (e.g. the selection is in a frame), the popup opens instead', async () => {
    await page.evaluate(() => {
      document.activeElement?.blur();
      getSelection().removeAllRanges();
    });
    const before = stats.anthropic.length;
    await runOnTab(tabId, { t: 'selection', replace: true, text: 'Text selected in a frame' });
    await until('the popup', () => uiNode((n) => hasClass('pop')(n)).then((p) => p?.html.includes('JA(Text selected in a frame)')));
    assert.equal(stats.anthropic.length, before + 1);
    assert.equal(lastSelectionRequest().body.messages[0].content, 'Text selected in a frame');
    await page.keyboard.press('Escape');
  });
  await cdp.detach();

  await step('an invalid key surfaces an actionable error', async () => {
    const card = options.locator('.card[data-provider=anthropic]');
    await card.locator('input.key').fill('sk-ant-wrong-key-000000000000000000');
    await card.locator('button.save').click();
    await options.waitForTimeout(200);
    await options.locator('#clearCache').click(); // cached pages need no API call, so no auth error would occur
    await options.waitForTimeout(200);
    await page.reload();
    await runOnTab(tabId, { t: 'start' });
    await page.waitForTimeout(1200);
    const status = await sw.evaluate((id) => chrome.tabs.sendMessage(id, { t: 'status' }), tabId);
    assert.equal(status.error?.code, 'auth');
    await page.screenshot({ path: `${ART}/error.png` });
  });

  await step('OpenAI Responses API path (gpt-6-luna, store:false, reasoning none)', async () => {
    const card = options.locator('.card[data-provider=openai]');
    await card.locator('input.key').fill('sk-proj-openai-test-key-000000000000');
    await card.locator('button.save').click();
    await card.locator('.badge.set').waitFor();
    await setSettings({ provider: 'openai' });
    const before = stats.openai.length;
    await card.locator('button.test').click();
    await card.locator('.result.err, .result.ok').waitFor();
    const req = stats.openai[before];
    assert.ok(req, 'request reached the OpenAI endpoint');
    assert.equal(req.body.model, 'gpt-6-luna');
    assert.equal(req.body.store, false);
    assert.deepEqual(req.body.reasoning, { effort: 'none' });
    assert.equal(req.body.stream, true);
    await setSettings({ provider: 'anthropic' });
  });

  await step('OpenAI-compatible / local LLM endpoint (no key, <think> output filtered)', async () => {
    const card = options.locator('.card[data-provider=custom]');
    await card.locator('input.baseurl').fill(`${ORIGIN}/compat/v1/`);
    await card.locator('button.save-url').click();
    await card.locator('.result.ok').waitFor();
    await card.locator('input.model').fill('local-model');
    await card.locator('input.model').dispatchEvent('change');
    await card.locator('input[type=radio]').check();
    await card.locator('.badge.set').waitFor();
    await card.locator('button.test').click();
    await card.locator('.result.ok').waitFor({ timeout: 5000 });
    const req = stats.compat.at(-1);
    assert.equal(req.body.model, 'local-model');
    assert.equal(req.body.stream, true);
    assert.equal(req.body.messages[0].role, 'system');
    assert.equal(req.headers['authorization'], 'Bearer not-needed');
    await page.reload();
    await page.evaluate(() => scrollTo(0, 0));
    await runOnTab(tabId, { t: 'start' });
    await page.waitForFunction(() => document.getElementById('p1').textContent === 'LOCAL(Read the docs before you run npm install.)', null, { timeout: 5000 });
    assert.equal(await page.locator('#link').getAttribute('href'), 'https://example.com/docs');
    await runOnTab(tabId, { t: 'stop' });
    await options.screenshot({ path: `${ART}/options-custom.png`, fullPage: true });
    await setSettings({ provider: 'anthropic' });
  });

  console.log(`\nmock first paint after trigger: ${firstPaint} ms`);
} finally {
  await ctx.close();
  server.close();
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} e2e checks passed`);
process.exit(failed.length ? 1 : 0);
