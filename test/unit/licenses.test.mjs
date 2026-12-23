// The zip must carry our license and the license texts of everything in the bundles.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { thirdPartyLicenses } from '../../scripts/licenses.mjs';

const REPO = path.resolve(import.meta.dirname, '../..');
const RULE = '='.repeat(80);
let tmp;
beforeAll(() => {
  tmp = mkdtempSync(path.join(tmpdir(), 'ft-licenses-'));
});
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

/** Files in a zip made by scripts/package.mjs: name -> contents. */
function unzip(zip) {
  const files = new Map();
  const end = zip.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1'));
  let at = zip.readUInt32LE(end + 16);
  for (let n = zip.readUInt16LE(end + 10); n > 0; n--) {
    const [size, nameLength, local] = [zip.readUInt32LE(at + 20), zip.readUInt16LE(at + 28), zip.readUInt32LE(at + 42)];
    const name = zip.toString('utf8', at + 46, at + 46 + nameLength);
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const body = zip.subarray(start, start + size);
    files.set(name, zip.readUInt16LE(at + 10) === 8 ? inflateRawSync(body) : body);
    at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
  }
  return files;
}

describe('the packaged zip', () => {
  let files;
  let list;
  let metafiles;
  beforeAll(() => {
    const run = (cwd, script, ...args) => execFileSync(process.execPath, [path.join(REPO, 'scripts', script), ...args], { cwd, stdio: 'pipe' });
    const metafile = path.join(tmp, 'meta.json');
    run(REPO, 'build.mjs', '--outdir', path.join(tmp, 'dist'), '--metafile', metafile);
    run(tmp, 'package.mjs'); // zips ./dist
    metafiles = JSON.parse(readFileSync(metafile, 'utf8'));
    files = unzip(readFileSync(path.join(tmp, readdirSync(tmp).find((f) => f.endsWith('.zip')))));
    list = files.get('THIRD_PARTY_LICENSES.txt')?.toString('utf8');
  }, 60_000);

  it('contains our own license', () => {
    expect(files.get('LICENSE')?.toString('utf8')).toBe(readFileSync(path.join(REPO, 'LICENSE'), 'utf8'));
  });

  it('was checked for every script in it', () => {
    const outputs = metafiles.flatMap((m) => Object.keys(m.outputs)).map((o) => path.basename(o));
    expect([...files.keys()].filter((f) => f.endsWith('.js')).sort()).toEqual(outputs.sort());
  });

  it('lists every bundled package with its version and full license text', () => {
    // Found from the paths alone, independently of scripts/licenses.mjs.
    const inputs = metafiles.flatMap((m) => Object.values(m.outputs)).flatMap((o) => Object.keys(o.inputs));
    const names = new Set(inputs.map((i) => /.*node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(i)?.[1]).filter(Boolean));
    expect(names.size).toBeGreaterThan(0);
    for (const name of names) {
      const dir = path.join(REPO, 'node_modules', name);
      const { version, license } = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'));
      const section = list.split(`${RULE}\n${name} ${version}\n`)[1]?.split(`${RULE}\n`)[1];
      expect(section, name).toBeDefined();
      expect(list).toContain(`- ${name} ${version} (${license})\n`);
      const own = readdirSync(dir).filter((f) => /^(licen[cs]e|notice)/i.test(f));
      if (!own.length) expect(section, name).toContain('not included in the npm package; copied from https://');
      for (const f of own) expect(section, `${name}/${f}`).toContain(readFileSync(path.join(dir, f), 'utf8').trim());
    }
  });

  it('includes the licenses of code copied into the SDKs', () => {
    const inputs = metafiles.flatMap((m) => Object.values(m.outputs)).flatMap((o) => Object.keys(o.inputs));
    if (inputs.some((i) => i.includes('/internal/qs/'))) expect(list).toContain('Copyright (c) 2014, Nathan LaFreniere');
    if (inputs.some((i) => i.includes('sdk/_vendor/partial-json-parser/'))) expect(list).toContain('Copyright (c) 2017 indgov');
  });

  it('does not expose the license files to web pages', () => {
    expect(JSON.parse(files.get('manifest.json').toString('utf8'))).not.toHaveProperty('web_accessible_resources');
  });
});

describe('thirdPartyLicenses', () => {
  let count = 0;
  /** Writes a project whose bundle.js contains `bundled`, and lists its licenses. */
  function licensesOf(tree, bundled, supplements = {}) {
    const root = path.join(tmp, `project-${count++}`);
    for (const [file, content] of Object.entries({ 'package.json': { name: 'app', version: '1.0.0' }, 'src/index.js': '', ...tree })) {
      mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      writeFileSync(path.join(root, file), typeof content === 'string' ? content : JSON.stringify(content));
    }
    const inputs = Object.fromEntries(['src/index.js', ...bundled].map((f) => [f, { bytesInOutput: 1 }]));
    return thirdPartyLicenses([{ outputs: { 'out/bundle.js': { inputs } } }], { root, supplements });
  }
  const pkg = (name, extra) => ({ name, version: '2.0.0', license: 'MIT', ...extra });

  it('includes LICENSE and NOTICE files of bundled packages only', async () => {
    const text = await licensesOf(
      {
        'node_modules/a/package.json': pkg('a'),
        'node_modules/a/LICENSE': 'License of a\n',
        'node_modules/a/NOTICE': 'Notice of a\n',
        'node_modules/a/esm/package.json': { type: 'module' },
        'node_modules/a/esm/index.js': '',
        'node_modules/b/package.json': pkg('b'),
        'node_modules/b/LICENSE': 'License of b\n',
      },
      ['node_modules/a/esm/index.js'],
    );
    expect(text).toContain('- a 2.0.0 (MIT)\n');
    expect(text).toContain('--- LICENSE ---\n\nLicense of a\n');
    expect(text).toContain('--- NOTICE ---\n\nNotice of a\n');
    expect(text).not.toContain('License of b');
    expect(text).not.toContain('- app');
  });

  it('lists both versions when two are bundled', async () => {
    const text = await licensesOf(
      {
        'node_modules/a/package.json': pkg('a'),
        'node_modules/a/LICENSE': 'License of a 2',
        'node_modules/a/index.js': '',
        'node_modules/c/node_modules/a/package.json': pkg('a', { version: '1.0.0' }),
        'node_modules/c/node_modules/a/LICENSE': 'License of a 1',
        'node_modules/c/node_modules/a/index.js': '',
      },
      ['node_modules/a/index.js', 'node_modules/c/node_modules/a/index.js'],
    );
    expect(text).toContain('License of a 1');
    expect(text).toContain('License of a 2');
  });

  it('fails when a package has no license text', async () => {
    // A NOTICE, or a source file named "license", is not a license text.
    const tree = { 'node_modules/a/package.json': pkg('a'), 'node_modules/a/NOTICE': 'x', 'node_modules/a/license.js': '' };
    await expect(licensesOf(tree, ['node_modules/a/license.js'])).rejects.toThrow('No license text found for a@2.0.0');
  });

  it('fails when code copied into a package has no license text', async () => {
    const tree = { 'node_modules/a/package.json': pkg('a'), 'node_modules/a/LICENSE': 'x', 'node_modules/a/_vendor/z/index.js': '' };
    const bundled = ['node_modules/a/_vendor/z/index.js'];
    await expect(licensesOf(tree, bundled)).rejects.toThrow('No license text found for a@2.0.0/_vendor/z');
    const text = await licensesOf({ ...tree, 'node_modules/a/src/_vendor/z/LICENSE': 'License of z' }, bundled);
    expect(text).toContain('License of z');
  });

  it('uses a supplement only for the exact version, and says where it came from', async () => {
    const tree = { 'node_modules/a/package.json': pkg('a'), 'node_modules/a/index.js': '' };
    const supplement = { file: 'licenses/standardwebhooks.txt', source: 'https://example.com/LICENSE' };
    const text = await licensesOf(tree, ['node_modules/a/index.js'], { 'a@2.0.0': supplement });
    expect(text).toContain('--- LICENSE (not included in the npm package; copied from https://example.com/LICENSE) ---');
    await expect(licensesOf(tree, ['node_modules/a/index.js'], { 'a@1.0.0': supplement })).rejects.toThrow('a@2.0.0');
  });

  it('fails when a bundled file cannot be traced to a package', async () => {
    await expect(licensesOf({}, ['some-plugin:virtual'])).rejects.toThrow('some-plugin:virtual');
  });
});
