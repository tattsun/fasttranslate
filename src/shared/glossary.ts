/**
 * User glossary. One entry per line:
 *   pull request = プルリクエスト     fixed translation
 *   Kubernetes                        keep the term untranslated
 *   # comment
 * Separators, in order of preference: "=>", "→", a tab, "=".
 */
export interface GlossaryEntry {
  src: string;
  /** Empty: keep the term as it is. */
  dst: string;
}

export const MAX_GLOSSARY_ENTRIES = 300;
const MAX_TERM = 200;
const SEPARATORS = ['=>', '→', '\t', '='];

export function parseGlossary(text: string): GlossaryEntry[] {
  const out: GlossaryEntry[] = [];
  const seen = new Set<string>();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    let src = line;
    let dst = '';
    for (const sep of SEPARATORS) {
      const at = line.indexOf(sep);
      if (at >= 0) {
        src = line.slice(0, at).trim();
        dst = line.slice(at + sep.length).trim();
        break;
      }
    }
    if (!src || src.length > MAX_TERM || dst.length > MAX_TERM) continue;
    const k = src.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ src, dst });
    if (out.length >= MAX_GLOSSARY_ENTRIES) break;
  }
  return out;
}

/** Plain text of a page segment: markup tokens removed, the three escapes decoded. */
function plain(segment: string): string {
  return segment
    .replace(/<\/?[gx]\d+\/?>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

/**
 * Entries whose source term occurs in any of the texts (case-insensitive), so a
 * request only carries the part of the glossary that can matter for it.
 */
export function relevantEntries(entries: readonly GlossaryEntry[], texts: readonly string[]): GlossaryEntry[] {
  if (!entries.length) return [];
  const hay = texts.map((t) => plain(t).toLowerCase());
  return entries.filter((e) => {
    const needle = e.src.toLowerCase();
    return hay.some((h) => h.includes(needle));
  });
}
