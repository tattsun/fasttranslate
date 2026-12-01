// UI languages of the extension.
//   en, ja        scripts/locales.mjs (source of truth: every key is defined there)
//   other locales scripts/locales/<chrome locale code>.mjs — `export default { key: 'message', … }`
//
//   node scripts/i18n.mjs [code…]   check the locale files (placeholders, unknown and missing keys)
import { readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { MESSAGES } from './locales.mjs';

/** Chrome locale code -> { key: message }. Missing keys fall back to English at build time. */
export async function loadLocales() {
  const out = { en: {}, ja: {} };
  for (const [key, m] of Object.entries(MESSAGES)) {
    out.en[key] = m.en;
    if (m.ja !== undefined) out.ja[key] = m.ja;
  }
  const dir = new URL('./locales/', import.meta.url);
  for (const f of (await readdir(dir)).filter((f) => f.endsWith('.mjs')).sort()) {
    out[f.slice(0, -4)] = (await import(new URL(f, dir).href)).default;
  }
  return out;
}

/** $1, $2… (chrome.i18n substitutions) and %s (context menu selection) must survive translation. */
const tokens = (s) => (s.match(/\$\d|%s/g) ?? []).sort().join(' ') || 'none';

// Chrome Web Store limits for the manifest name and description.
const LIMITS = { extName: 75, extDesc: 132 };

export function checkLocale(messages) {
  const errors = [];
  const missing = [];
  for (const [key, v] of Object.entries(messages)) {
    const src = MESSAGES[key];
    if (!src) errors.push(`unknown key "${key}"`);
    else if (typeof v !== 'string' || !v.trim()) errors.push(`"${key}" is empty`);
    else if (tokens(v) !== tokens(src.en)) errors.push(`"${key}": placeholders ${tokens(v)}, expected ${tokens(src.en)}`);
    else if (LIMITS[key] && v.length > LIMITS[key]) errors.push(`"${key}" is ${v.length} characters (max ${LIMITS[key]})`);
  }
  for (const key of Object.keys(MESSAGES)) if (!(key in messages)) missing.push(key);
  return { errors, missing };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const only = process.argv.slice(2);
  const all = await loadLocales();
  let failed = false;
  for (const [code, messages] of Object.entries(all)) {
    if (only.length && !only.includes(code)) continue;
    const { errors, missing } = checkLocale(messages);
    failed ||= errors.length > 0;
    console.log(`${errors.length ? '✗' : '✓'} ${code}: ${Object.keys(messages).length} messages, ${missing.length} missing, ${errors.length} errors`);
    for (const e of errors) console.log(`    error: ${e}`);
    if (missing.length) console.log(`    missing: ${missing.join(', ')}`);
  }
  process.exit(failed ? 1 : 0);
}
