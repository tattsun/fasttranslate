// Renders the Chrome Web Store images from the real extension UI.
//   npm run store:assets
// The extension runs against the local mock API; translations come from store/demo/ja.json
// (hand-written, to stand in for the model's output in the screenshots).
import { chromium } from 'playwright-core';
import { copyFile, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { ICON_SVG } from '../scripts/icon-svg.mjs';
import { MOCK_KEY, startServer } from '../test/e2e/server.mjs';
import { ensureFonts } from './fonts.mjs';

const EXT = path.resolve('dist-test');
const ORIGIN = 'http://127.0.0.1:8787';
const W = 1120; // browser content area inside the 1280x800 screenshot
const H = 606;

const CAPTIONS = {
  en: [
    ['Translate the page you’re reading — in place', 'Visible text first, streamed in as it’s ready. Links, formatting and layout stay intact.'],
    ['Bilingual mode', 'Keep the original and read the translation right below it.'],
    ['Translate just what you select', 'Press Alt+S or right-click — the translation streams into a popup.'],
    ['Your key, your model', 'Claude, OpenAI, or any OpenAI-compatible API — including local LLMs like Ollama.'],
    ['Private by design', 'Keys are encrypted on your device. No servers of ours, no tracking.'],
  ],
  ja: [
    ['読んでいるページを、その場で翻訳', '見えている部分から順に反映。リンクも書式もレイアウトもそのまま。'],
    ['原文と並べて読める併記モード', '原文のすぐ下に訳文を表示します。'],
    ['選択したテキストだけを翻訳', 'Alt+S か右クリックで、訳文がポップアップに流れ込みます。'],
    ['自分のキー、自分のモデル', 'Claude・OpenAI・OpenAI 互換 API（Ollama などのローカル LLM も）に対応。'],
    ['プライバシー重視の設計', 'キーは端末内で暗号化。開発者のサーバーもトラッキングもありません。'],
  ],
};
const TAGLINE = { en: 'AI page translation with your own API key', ja: '自分の API キーで、AI ページ翻訳' };
const FONT = `'Noto Sans JP',sans-serif`;
const BG = 'linear-gradient(135deg,#4338ca 0%,#6d28d9 55%,#9333ea 100%)';

const FONTCONFIG_FILE = await ensureFonts();
const dictionary = JSON.parse(await readFile('store/demo/ja.json', 'utf8'));
const { server } = await startServer({ dictionary });
const dataUrl = (buf) => `data:image/png;base64,${buf.toString('base64')}`;
const iconUrl = `data:image/svg+xml;base64,${Buffer.from(ICON_SVG).toString('base64')}`;

function frame({ title, sub, shot, url, popup }) {
  return `<!doctype html><html><body style="margin:0;width:1280px;height:800px;overflow:hidden;position:relative;background:${BG};font-family:${FONT}">
  <div style="position:absolute;left:80px;right:80px;top:42px;color:#fff">
    <div style="font-size:38px;font-weight:800;letter-spacing:-0.01em;line-height:1.2">${title}</div>
    <div style="font-size:20px;opacity:.9;margin-top:10px;line-height:1.4">${sub}</div>
  </div>
  <div style="position:absolute;left:80px;top:172px;width:${W}px;height:${H + 44}px;border-radius:14px;overflow:hidden;background:#fff;box-shadow:0 30px 80px rgba(0,0,0,.35)">
    <div style="height:44px;background:#eef0f3;display:flex;align-items:center;gap:8px;padding:0 14px;border-bottom:1px solid #e2e5e9;box-sizing:border-box">
      <span style="width:12px;height:12px;border-radius:50%;background:#ff5f57"></span>
      <span style="width:12px;height:12px;border-radius:50%;background:#febc2e"></span>
      <span style="width:12px;height:12px;border-radius:50%;background:#28c840"></span>
      <div style="flex:1;margin:0 14px;height:28px;border-radius:14px;background:#fff;color:#5f6368;font:14px/28px system-ui,sans-serif;padding-left:14px">${url}</div>
      <img src="${iconUrl}" width="22" height="22">
    </div>
    <img src="${dataUrl(shot)}" style="display:block;width:${W}px;height:${H}px">
  </div>
  ${popup ? `<img src="${dataUrl(popup.buf)}" style="position:absolute;left:${80 + W - 320 - 10}px;top:${172 + 46}px;width:320px;height:${popup.h}px;border-radius:10px;box-shadow:0 12px 40px rgba(0,0,0,.28),0 0 0 1px rgba(0,0,0,.08)">` : ''}
  </body></html>`;
}

function promo(lang, w, h, shot) {
  const big = w > 1000;
  return `<!doctype html><html><body style="margin:0;width:${w}px;height:${h}px;overflow:hidden;position:relative;background:${BG};font-family:${FONT};color:#fff">
  <div style="position:absolute;left:${big ? 90 : 34}px;top:50%;transform:translateY(-50%)">
    <img src="${iconUrl}" width="${big ? 120 : 84}" height="${big ? 120 : 84}" style="display:block;margin-bottom:${big ? 26 : 14}px">
    <div style="font-size:${big ? 64 : 36}px;font-weight:800;letter-spacing:-0.02em">FastTranslate</div>
    <div style="font-size:${big ? 26 : 16}px;opacity:.92;margin-top:${big ? 12 : 6}px;max-width:${big ? 520 : 370}px;line-height:1.4">${TAGLINE[lang]}</div>
    ${big ? `<div style="display:flex;gap:10px;margin-top:28px;font-size:18px">${['Claude', 'OpenAI', 'Local LLM'].map((t) => `<span style="padding:6px 14px;border-radius:999px;background:rgba(255,255,255,.18)">${t}</span>`).join('')}</div>` : ''}
  </div>
  ${big ? `<img src="${dataUrl(shot)}" style="position:absolute;left:720px;top:70px;width:${W * 0.62}px;border-radius:12px;box-shadow:0 30px 80px rgba(0,0,0,.35)">` : ''}
  </body></html>`;
}

for (const lang of ['en', 'ja']) {
  const out = `store/images/${lang}`;
  await mkdir(out, { recursive: true });
  const ctx = await chromium.launchPersistentContext('', {
    ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : { channel: 'chromium' }),
    headless: true,
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, `--lang=${lang}`],
    env: { ...process.env, LANGUAGE: lang, FONTCONFIG_FILE },
    locale: lang,
    viewport: { width: W, height: H },
    deviceScaleFactor: 2,
  });
  const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent('serviceworker'));
  const extId = new URL(sw.url()).host;
  const setSettings = (patch) =>
    sw.evaluate(async (p) => {
      const { settings } = await chrome.storage.local.get('settings');
      await chrome.storage.local.set({ settings: { ...settings, ...p, models: { ...settings.models, ...(p.models ?? {}) } } });
    }, patch);
  const run = (tabId, m) => sw.evaluate(([id, msg]) => globalThis.__ft.runOnTab(id, msg), [tabId, m]);
  const status = (tabId) => sw.evaluate((id) => chrome.tabs.sendMessage(id, { t: 'status' }), tabId);

  const options = await ctx.newPage();
  await options.goto(`chrome-extension://${extId}/options.html`);
  await options.evaluate((k) => chrome.runtime.sendMessage({ t: 'setKey', provider: 'anthropic', key: k }), MOCK_KEY);
  await setSettings({ targetLang: 'ja', displayMode: 'replace', customBaseUrl: 'http://localhost:11434/v1', models: { custom: 'qwen3:8b' } });

  const page = await ctx.newPage();
  await page.goto(`${ORIGIN}/article.html`);
  const tabId = await sw.evaluate(async (o) => (await chrome.tabs.query({ url: `${o}/*` }))[0].id, ORIGIN);
  const waitDone = async () => {
    for (let i = 0; i < 100; i++) {
      const s = await status(tabId);
      if (s.total > 0 && s.pending === 0) return;
      await page.waitForTimeout(50);
    }
    throw new Error('translation did not finish');
  };
  const shots = [];

  // 1. Replace mode + popup
  await run(tabId, { t: 'start' });
  await waitDone();
  await page.waitForTimeout(250);
  const hero = await page.screenshot();
  await page.waitForTimeout(2600); // status badge fades out
  const heroClean = await page.screenshot();
  const pop = await ctx.newPage();
  await pop.setViewportSize({ width: 320, height: 200 });
  await pop.goto(`chrome-extension://${extId}/popup.html?tab=${tabId}`);
  await pop.locator('#toggle.active').waitFor();
  await pop.waitForTimeout(700);
  const popH = await pop.evaluate(() => document.documentElement.scrollHeight);
  const popup = { buf: await pop.screenshot({ fullPage: true }), h: popH };
  await pop.close();
  shots.push({ shot: hero, popup, url: 'blog.example.com/why-your-web-app-feels-slow' });

  // 2. Bilingual mode
  await run(tabId, { t: 'stop' });
  await setSettings({ displayMode: 'bilingual' });
  await page.evaluate(() => scrollTo(0, document.querySelector('h1').getBoundingClientRect().top + scrollY - 24));
  await run(tabId, { t: 'start' });
  await waitDone();
  await page.waitForTimeout(2600); // let the status badge fade out
  shots.push({ shot: await page.screenshot(), url: 'blog.example.com/why-your-web-app-feels-slow' });
  await run(tabId, { t: 'stop' });
  await setSettings({ displayMode: 'replace' });

  // 3. Selection popup on the untranslated page
  await page.evaluate(() => {
    const p = [...document.querySelectorAll('article p')].find((e) => e.textContent.includes('Before changing any code'));
    scrollTo(0, p.getBoundingClientRect().top + scrollY - 170);
    const r = document.createRange();
    r.selectNodeContents(p);
    getSelection().removeAllRanges();
    getSelection().addRange(r);
  });
  await run(tabId, { t: 'selection' });
  await page.waitForTimeout(1500);
  shots.push({ shot: await page.screenshot(), url: 'blog.example.com/why-your-web-app-feels-slow' });

  // 4. Engines, 5. Privacy (options page)
  await options.setViewportSize({ width: W, height: H });
  await options.reload();
  await options.locator('.card .badge.set').first().waitFor();
  await options.evaluate(() => scrollTo(0, 0));
  shots.push({ shot: await options.screenshot(), url: 'FastTranslate — Settings' });
  await options.evaluate(() => {
    const h = [...document.querySelectorAll('h2')][3];
    scrollTo(0, h.getBoundingClientRect().top + scrollY - 24);
  });
  shots.push({ shot: await options.screenshot(), url: 'FastTranslate — Settings' });

  // Compose
  const composer = await ctx.newPage();
  await composer.setViewportSize({ width: 1280, height: 800 });
  const names = ['01-translate', '02-bilingual', '03-selection', '04-engines', '05-privacy'];
  for (let i = 0; i < shots.length; i++) {
    const [title, sub] = CAPTIONS[lang][i];
    await composer.setContent(frame({ title, sub, ...shots[i] }));
    await composer.screenshot({ path: `${out}/${names[i]}.png`, scale: 'css' });
  }
  await composer.setViewportSize({ width: 440, height: 280 });
  await composer.setContent(promo(lang, 440, 280));
  await composer.screenshot({ path: `${out}/promo-small-440x280.png`, scale: 'css' });
  await composer.setViewportSize({ width: 1400, height: 560 });
  await composer.setContent(promo(lang, 1400, 560, heroClean));
  await composer.screenshot({ path: `${out}/promo-marquee-1400x560.png`, scale: 'css' });

  await ctx.close();
  console.log(`store/images/${lang}: ${names.length} screenshots + 2 promo images`);
}
// The listing also asks for the 128px store icon as a separate upload.
await copyFile('static/icons/icon-128.png', 'store/images/icon-128.png');
server.close();
