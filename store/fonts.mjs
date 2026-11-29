// Japanese fonts for rendering the store images.
// Downloads Noto Sans JP / Noto Serif JP (SIL OFL) from a pinned google/fonts commit,
// verifies their SHA-256, and writes a private fontconfig that prefers them and keeps
// Chinese-only CJK fonts (e.g. WenQuanYi) out, so kanji never render with Chinese glyphs.
// Nothing outside store/.fonts/ is touched; only the Chromium we launch uses this config.
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const COMMIT = '5026800714d07231937d92eb4cceabf06e05d74e';
const FONTS = [
  { file: 'NotoSansJP[wght].ttf', url: 'ofl/notosansjp/NotoSansJP%5Bwght%5D.ttf', sha256: 'c2f3b4d463500a2ddcd3849cded1fceeb9fd6d1c32e6cbecd568453ba50fc68f' },
  { file: 'NotoSerifJP[wght].ttf', url: 'ofl/notoserifjp/NotoSerifJP%5Bwght%5D.ttf', sha256: '2fd527ba12b6a44ec30d796d633360da0aeba6c5d4af1304ce12bb4dc15a7dfc' },
];

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

/** @returns {Promise<string>} path to a fonts.conf for FONTCONFIG_FILE */
export async function ensureFonts() {
  const dir = path.resolve('store/.fonts');
  await mkdir(dir, { recursive: true });
  for (const f of FONTS) {
    const dest = path.join(dir, f.file);
    if (existsSync(dest) && sha256(await readFile(dest)) === f.sha256) continue;
    const res = await fetch(`https://raw.githubusercontent.com/google/fonts/${COMMIT}/${f.url}`);
    if (!res.ok) throw new Error(`download failed: ${f.file} (${res.status})`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (sha256(buf) !== f.sha256) throw new Error(`checksum mismatch: ${f.file}`);
    await writeFile(dest, buf);
  }
  const conf = path.join(dir, 'fonts.conf');
  await writeFile(
    conf,
    `<?xml version="1.0"?>
<!DOCTYPE fontconfig SYSTEM "fonts.dtd">
<fontconfig>
  <include ignore_missing="yes">/etc/fonts/fonts.conf</include>
  <dir>${dir}</dir>
  <cachedir>${path.join(dir, 'cache')}</cachedir>
  <selectfont>
    <rejectfont>
      <pattern><patelt name="family"><string>WenQuanYi Zen Hei</string></patelt></pattern>
      <pattern><patelt name="family"><string>WenQuanYi Zen Hei Mono</string></patelt></pattern>
      <pattern><patelt name="family"><string>WenQuanYi Zen Hei Sharp</string></patelt></pattern>
      <pattern><patelt name="family"><string>Unifont</string></patelt></pattern>
    </rejectfont>
  </selectfont>
  <alias binding="strong"><family>sans-serif</family><prefer><family>Noto Sans JP</family></prefer></alias>
  <alias binding="strong"><family>serif</family><prefer><family>Noto Serif JP</family></prefer></alias>
  <alias binding="strong"><family>system-ui</family><prefer><family>Noto Sans JP</family></prefer></alias>
  <match target="pattern">
    <test name="lang" compare="contains"><string>ja</string></test>
    <edit name="family" mode="prepend" binding="strong"><string>Noto Sans JP</string></edit>
  </match>
</fontconfig>
`,
  );
  return conf;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve('store/fonts.mjs')) {
  console.log(await ensureFonts());
}
