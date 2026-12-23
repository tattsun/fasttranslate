// Build the extension into dist/ (or dist-test/ with --mock for the e2e harness).
//   node scripts/build.mjs            production build (minified)
//   node scripts/build.mjs --dev      readable output + sourcemaps
//   node scripts/build.mjs --test     e2e build: test hooks + access to the local fixture server, real APIs
//   node scripts/build.mjs --mock     like --test, and API calls go to the local mock server
// For the tests: --outdir <dir> builds somewhere else, --metafile <file> saves esbuild's metafiles.
import { build } from 'esbuild';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { checkLocale, loadLocales } from './i18n.mjs';
import { thirdPartyLicenses } from './licenses.mjs';
import { MESSAGES } from './locales.mjs';

const { values: args } = parseArgs({
  options: {
    dev: { type: 'boolean' },
    test: { type: 'boolean' },
    mock: { type: 'boolean' },
    outdir: { type: 'string' },
    metafile: { type: 'string' },
  },
});
const fixture = process.env.FT_FIXTURE_ORIGIN || 'http://127.0.0.1:8787';
const mock = args.mock ? fixture : '';
const test = args.test || !!mock;
const dev = args.dev || test;
const outdir = args.outdir ?? (test ? 'dist-test' : 'dist');
const pkg = JSON.parse(await readFile('package.json', 'utf8'));
// CI sets FT_VERSION from the release tag (v1.2.3 -> 1.2.3).
const version = process.env.FT_VERSION || pkg.version;
if (!/^\d+(\.\d+){0,3}$/.test(version)) throw new Error(`Invalid extension version "${version}" (expected 1-4 dot-separated integers)`);

await rm(outdir, { recursive: true, force: true });
await mkdir(outdir, { recursive: true });

const common = {
  bundle: true,
  minify: !dev,
  sourcemap: dev ? 'inline' : false,
  target: 'chrome120',
  platform: 'browser',
  legalComments: 'none', // the license texts go into THIRD_PARTY_LICENSES.txt instead
  metafile: true,
  logLevel: 'warning',
  define: {
    __ANTHROPIC_BASE_URL__: JSON.stringify(mock ? `${mock}/anthropic` : ''),
    __OPENAI_BASE_URL__: JSON.stringify(mock ? `${mock}/openai/v1` : ''),
    __FT_TEST__: String(test),
  },
};

const builds = await Promise.all([
  build({ ...common, entryPoints: { background: 'src/background/index.ts' }, format: 'esm', outdir }),
  build({ ...common, entryPoints: { content: 'src/content/index.ts' }, format: 'iife', outdir }),
  build({ ...common, entryPoints: { popup: 'src/popup/index.ts', options: 'src/options/index.ts' }, format: 'esm', outdir }),
]);

// licenses: ours, and those of the packages in the bundles
const metafiles = builds.map((b) => b.metafile);
await cp('LICENSE', `${outdir}/LICENSE`);
await writeFile(`${outdir}/THIRD_PARTY_LICENSES.txt`, await thirdPartyLicenses(metafiles));
if (args.metafile) await writeFile(args.metafile, JSON.stringify(metafiles));

// static assets
for (const f of ['popup.html', 'popup.css', 'options.html', 'options.css', 'content.css', 'icons']) {
  await cp(`static/${f}`, `${outdir}/${f}`, { recursive: true });
}

// _locales from scripts/locales.mjs (en, ja) and scripts/locales/*.mjs (see scripts/i18n.mjs)
const locales = await loadLocales();
for (const [lang, messages] of Object.entries(locales)) {
  const { errors, missing } = checkLocale(messages);
  if (errors.length) throw new Error(`_locales/${lang}:\n  ${errors.join('\n  ')}`);
  if (missing.length) console.warn(`_locales/${lang}: ${missing.length} untranslated, English used (${missing.join(', ')})`);
  const out = {};
  for (const [key, m] of Object.entries(MESSAGES)) {
    let message = messages[key] ?? m.en;
    const placeholders = {};
    message = message.replace(/\$(\d)/g, (_, n) => {
      placeholders[`p${n}`] = { content: `$${n}` };
      return `$P${n}$`;
    });
    out[key] = Object.keys(placeholders).length ? { message, placeholders } : { message };
  }
  await mkdir(`${outdir}/_locales/${lang}`, { recursive: true });
  await writeFile(`${outdir}/_locales/${lang}/messages.json`, JSON.stringify(out, null, 2));
}

// manifest
const apiOrigins = ['https://api.anthropic.com', 'https://api.openai.com'];
// connect-src must allow user-configured OpenAI-compatible endpoints (local LLM servers on
// http://localhost or the LAN, OpenRouter, …), so it cannot list fixed hosts. Script execution
// stays locked to the extension's own files.
const connect = ['https:', 'http:'];
const testHosts = test ? [`${fixture}/*`] : [];
const manifest = {
  manifest_version: 3,
  name: '__MSG_extName__',
  short_name: 'FastTranslate',
  description: '__MSG_extDesc__',
  version,
  default_locale: 'en',
  minimum_chrome_version: '120',
  icons: { 16: 'icons/icon-16.png', 32: 'icons/icon-32.png', 48: 'icons/icon-48.png', 128: 'icons/icon-128.png' },
  action: {
    default_popup: 'popup.html',
    default_title: '__MSG_actionTitle__',
    default_icon: { 16: 'icons/icon-16.png', 32: 'icons/icon-32.png' },
  },
  options_ui: { page: 'options.html', open_in_tab: true },
  background: { service_worker: 'background.js', type: 'module' },
  // No broad host access by default: pages are reached through activeTab (a click / shortcut),
  // and auto-translation asks for per-site access at runtime.
  permissions: ['storage', 'activeTab', 'scripting', 'contextMenus'],
  host_permissions: [...apiOrigins.map((o) => `${o}/*`), ...testHosts],
  optional_host_permissions: ['*://*/*'],
  commands: {
    'toggle-translation': { suggested_key: { default: 'Alt+A' }, description: '__MSG_cmdToggle__' },
    'translate-selection': { suggested_key: { default: 'Alt+S' }, description: '__MSG_cmdSelection__' },
    'translate-selection-replace': { suggested_key: { default: 'Alt+Shift+S' }, description: '__MSG_cmdSelectionReplace__' },
  },
  content_security_policy: {
    extension_pages: [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self'",
      "img-src 'self' data:",
      `connect-src ${connect.join(' ')}`,
      "object-src 'none'",
      "base-uri 'none'",
      "form-action 'none'",
      "frame-ancestors 'none'",
    ].join('; '),
  },
  // Nothing outside this extension may message it.
  externally_connectable: { ids: [], matches: [] },
};
await writeFile(`${outdir}/manifest.json`, JSON.stringify(manifest, null, 2));
console.log(`built ${outdir}/ (v${version}${test ? ', test build' : ''}${mock ? `, mock API at ${mock}` : ''})`);
