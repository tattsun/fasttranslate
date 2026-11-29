// Render static/icons/icon-{16,32,48,128}.png from an inline SVG using Chromium.
//   CHROMIUM=/path/to/chrome node scripts/icons.mjs
import { chromium } from 'playwright-core';
import { mkdir } from 'node:fs/promises';

const SVG = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#6366f1"/>
      <stop offset="1" stop-color="#9333ea"/>
    </linearGradient>
  </defs>
  <rect x="4" y="4" width="120" height="120" rx="28" fill="url(#g)"/>
  <path d="M30 42 h40 M50 34 v8 M36 42 c4 18 18 30 34 34 M64 42 c-4 18 -16 30 -32 36"
        stroke="#fff" stroke-opacity=".55" stroke-width="7" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M84 22 L58 70 h18 l-8 36 l30 -50 h-19 z" fill="#fff" stroke="#fff" stroke-width="4" stroke-linejoin="round"/>
</svg>`;

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/opt/ms-playwright/chromium-1255/chrome-linux64/chrome' });
const page = await browser.newPage();
await mkdir('static/icons', { recursive: true });
for (const size of [16, 32, 48, 128]) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<html><body style="margin:0;background:transparent">${SVG.replace('<svg ', `<svg width="${size}" height="${size}" `)}</body></html>`);
  await page.screenshot({ path: `static/icons/icon-${size}.png`, omitBackground: true });
}
await browser.close();
console.log('icons written');
