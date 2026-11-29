// Render static/icons/icon-{16,32,48,128}.png from an inline SVG using Chromium.
//   node scripts/icons.mjs   (CHROMIUM=/path/to/chrome to use a specific binary)
import { chromium } from 'playwright-core';
import { mkdir } from 'node:fs/promises';
import { ICON_SVG } from './icon-svg.mjs';

const SVG = ICON_SVG;

const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
const page = await browser.newPage();
await mkdir('static/icons', { recursive: true });
// Chrome Web Store guideline: the 128px icon holds 96x96 artwork with 16px transparent padding.
// The small toolbar sizes use the full canvas so they stay legible.
for (const [size, art] of [[16, 16], [32, 32], [48, 48], [128, 96]]) {
  const pad = (size - art) / 2;
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(
    `<html><body style="margin:0;background:transparent"><div style="padding:${pad}px">${SVG.replace('<svg ', `<svg width="${art}" height="${art}" style="display:block" `)}</div></body></html>`,
  );
  await page.screenshot({ path: `static/icons/icon-${size}.png`, omitBackground: true });
}
await browser.close();
console.log('icons written');
