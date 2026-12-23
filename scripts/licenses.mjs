// THIRD_PARTY_LICENSES.txt: the license texts of every package that ends up in the bundles.
// The packages come from esbuild's metafiles, so a new dependency is picked up by itself.
// Texts are copied from the installed packages. If one is missing, the build fails until the
// text is added to SUPPLEMENTS.
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

const LICENSE_FILE = /^(?:(?:un)?licen[cs]es?|copying)(?:[-._ ].*)?$/i;
const NOTICE_FILE = /^(?:(?:notices?|copyright)(?:[-._ ].*)?|third[-_. ]?party.*)$/i;
const CODE_FILE = /\.(?:[cm]?[jt]sx?|json|map)$/i;

// Other projects' code copied into a package. It needs its own license text.
// internal/qs is where the OpenAI and Anthropic SDKs keep their copy of qs.
const VENDORED = /(?:^|\/)((?:_?vendor(?:ed)?|third[-_]?party)\/(?:@[^/]+\/)?[^/]+|internal\/qs)/i;

// License texts that a package should ship but does not, copied unchanged from upstream.
// Keys include the version on purpose: after an update, check that the text still applies.
const SUPPLEMENTS = {
  'standardwebhooks@1.3.0': {
    file: 'licenses/standardwebhooks.txt',
    source: 'https://github.com/standard-webhooks/standard-webhooks/blob/v1.3.0/libraries/LICENSE',
  },
  '@anthropic-ai/sdk@1.14.0/_vendor/partial-json-parser': {
    file: 'licenses/partial-json-parser.txt',
    source: 'https://registry.npmjs.org/partial-json-parser/-/partial-json-parser-1.2.2.tgz (package/LICENSE)',
  },
};

const posix = (p) => p.split(path.sep).join('/');
const readText = async (file) => (await readFile(file, 'utf8')).replace(/\r\n/g, '\n').replace(/^\n+|\s+$/g, '');

/** The package a file belongs to: the nearest package.json with a name and a version. */
async function packageOf(file, cache) {
  const dir = path.dirname(file);
  if (cache.has(dir)) return cache.get(dir);
  let found;
  const manifest = path.join(dir, 'package.json');
  if (existsSync(manifest)) {
    const { name, version, license } = JSON.parse(await readFile(manifest, 'utf8'));
    if (name && version) found = { name, version, license, dir };
  }
  if (!found) {
    if (path.dirname(dir) === dir) throw new Error(`No package.json found for a bundled file`);
    found = await packageOf(dir, cache);
  }
  cache.set(dir, found);
  return found;
}

/** Third-party packages in the bundles, sorted by name: { name, version, license, dir, files, bundles }. */
export async function bundledPackages(metafiles, root = process.cwd()) {
  const packages = new Map();
  const cache = new Map();
  for (const { outputs } of metafiles) {
    for (const [output, { inputs }] of Object.entries(outputs)) {
      for (const input of Object.keys(inputs)) {
        if (/^(?:<|\(disabled\):)/.test(input)) continue; // made by esbuild, not read from a file
        const file = path.resolve(root, input);
        if (!existsSync(file)) throw new Error(`Cannot tell which package "${input}" in ${output} comes from`);
        const pkg = await packageOf(file, cache);
        if (pkg.dir === path.resolve(root)) continue; // our own code
        const id = `${pkg.name}@${pkg.version}`;
        if (!packages.has(id)) packages.set(id, { ...pkg, files: new Set(), bundles: new Set() });
        packages.get(id).files.add(posix(path.relative(pkg.dir, file)));
        packages.get(id).bundles.add(path.basename(output));
      }
    }
  }
  return [...packages].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, pkg]) => pkg);
}

/** Every license text for one package: [{ title, text }]. Throws if one is missing. */
async function licenseTexts(pkg, supplements) {
  const id = `${pkg.name}@${pkg.version}`;
  const found = (await readdir(pkg.dir, { recursive: true, withFileTypes: true }))
    .filter((e) => e.isFile() && !CODE_FILE.test(e.name) && (LICENSE_FILE.test(e.name) || NOTICE_FILE.test(e.name)))
    .map((e) => posix(path.relative(pkg.dir, path.join(e.parentPath, e.name))))
    .filter((f) => !f.includes('node_modules/'))
    // The package's own files first, then those of code copied into it.
    .sort((a, b) => a.split('/').length - b.split('/').length || (a < b ? -1 : 1));
  const texts = [];
  for (const f of found) texts.push({ title: f, text: await readText(path.join(pkg.dir, f)) });

  const licenseDirs = found.filter((f) => LICENSE_FILE.test(path.posix.basename(f))).map((f) => path.posix.dirname(f));
  const missing = [];
  if (!licenseDirs.includes('.')) missing.push({ key: id, title: 'LICENSE' });
  for (const part of new Set([...pkg.files].map((f) => VENDORED.exec(f)?.[1]).filter(Boolean))) {
    const covered = licenseDirs.some((d) => `/${d}/`.includes(`/${part}/`) || `/${d}`.endsWith(`/${path.posix.dirname(part)}`));
    if (!covered) missing.push({ key: `${id}/${part}`, title: part });
  }
  for (const { key, title } of missing) {
    const extra = supplements[key];
    if (!extra) {
      throw new Error(
        `No license text found for ${key}, which is bundled into ${[...pkg.bundles].join(', ')}.\n` +
          'Get the text from its source repository and add it to SUPPLEMENTS in scripts/licenses.mjs.',
      );
    }
    texts.push({
      title: `${title} (not included in the npm package; copied from ${extra.source})`,
      text: await readText(new URL(extra.file, import.meta.url)),
    });
  }
  const empty = texts.find((t) => !t.text);
  if (empty) throw new Error(`Empty license text for ${id}: ${empty.title}`);
  return texts;
}

/** The contents of THIRD_PARTY_LICENSES.txt. */
export async function thirdPartyLicenses(metafiles, { root = process.cwd(), supplements = SUPPLEMENTS } = {}) {
  const packages = await bundledPackages(metafiles, root);
  const sections = [];
  for (const pkg of packages) {
    if (typeof pkg.license !== 'string') throw new Error(`${pkg.name}@${pkg.version} has no "license" in its package.json`);
    const texts = await licenseTexts(pkg, supplements);
    sections.push(
      [
        '='.repeat(80),
        `${pkg.name} ${pkg.version}`,
        `License: ${pkg.license}`,
        `Bundled into: ${[...pkg.bundles].sort().join(', ')}`,
        '='.repeat(80),
        ...texts.map(({ title, text }) => `\n--- ${title} ---\n\n${text}\n`),
      ].join('\n'),
    );
  }
  return [
    'Third-party licenses',
    '',
    'FastTranslate itself is licensed under the terms in the LICENSE file. Its scripts also',
    'contain the packages below, bundled by esbuild (unused code removed, the rest minified).',
    'A package can include code from other projects; those licenses are listed with it.',
    '',
    ...packages.map((p) => `- ${p.name} ${p.version} (${p.license})`),
    '',
    ...sections,
  ].join('\n');
}
