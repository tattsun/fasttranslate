import { localize, send, t } from '../shared/i18n';
import { LANGUAGES } from '../shared/languages';
import type { KeyStatus, TabStatus } from '../shared/messages';
import { getSettings, onSettingsChanged, PROVIDERS, updateSettings, type ProviderId, type Settings } from '../shared/settings';
import { formatTokens, formatUsd, getUsage, monthKey, onUsageChanged, summarize, type UsageData } from '../shared/usage';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

let settings: Settings;
let keys: KeyStatus | null = null;
let tabId: number | undefined;
let origin: string | null = null;
let restricted = false;
let status: TabStatus | null = null;

async function init(): Promise<void> {
  localize();
  const param = Number(new URLSearchParams(location.search).get('tab'));
  const tab = param ? await chrome.tabs.get(param) : (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
  tabId = tab?.id;
  const url = tab?.url ?? '';
  if (/^https?:\/\//.test(url)) origin = new URL(url).origin;
  else restricted = !url || !/^(file|https?):/.test(url);

  settings = await getSettings();
  const ks = await send<KeyStatus>({ t: 'keyStatus' });
  keys = ks.ok ? ks.data : null;

  // target languages
  const target = $<HTMLSelectElement>('target');
  for (const l of LANGUAGES) target.add(new Option(l.native, l.code));
  target.value = settings.targetLang;
  target.addEventListener('change', () => void updateSettings({ targetLang: target.value }));

  // engines
  const engine = $<HTMLSelectElement>('engine');
  engine.addEventListener('change', () => void updateSettings({ provider: engine.value as ProviderId }));

  // display mode
  document.querySelectorAll<HTMLButtonElement>('.seg button').forEach((b) =>
    b.addEventListener('click', () => void updateSettings({ displayMode: b.dataset.mode as Settings['displayMode'] })),
  );

  // always translate this site
  const always = $<HTMLInputElement>('always');
  always.addEventListener('change', onAlwaysChange);

  $('openOptions').addEventListener('click', () => void chrome.runtime.openOptionsPage());
  $('toggle').addEventListener('click', onToggle);

  // shortcuts
  const cmds = await chrome.commands.getAll();
  const toggleKey = cmds.find((c) => c.name === 'toggle-translation')?.shortcut;
  const selKey = cmds.find((c) => c.name === 'translate-selection')?.shortcut;
  const replaceKey = cmds.find((c) => c.name === 'translate-selection-replace')?.shortcut;
  if (toggleKey) {
    $('shortcut').textContent = toggleKey;
    $('shortcut').hidden = false;
  }
  $('hint').textContent = replaceKey
    ? t('shortcutHintReplace', [selKey || t('noShortcut'), replaceKey])
    : t('shortcutHint', selKey || t('noShortcut'));

  $('usage').addEventListener('click', () => void chrome.tabs.create({ url: chrome.runtime.getURL('options.html#usage') }));
  renderUsage(await getUsage());
  onUsageChanged(renderUsage);

  onSettingsChanged((s) => {
    settings = s;
    render();
  });
  render();
  await refreshStatus();
  setInterval(refreshStatus, 500);
}

function render(): void {
  const engine = $<HTMLSelectElement>('engine');
  engine.replaceChildren(
    ...(Object.keys(PROVIDERS) as ProviderId[]).map((p) => {
      const name = p === 'custom' ? t('short_custom') : PROVIDERS[p].short;
      const suffix =
        p === 'custom'
          ? customReady()
            ? ''
            : t('notConfiguredSuffix')
          : keys && !keys[p].set
            ? t('keyNotSetSuffix')
            : '';
      const label = `${name} · ${settings.models[p] || '—'}${suffix}`;
      return new Option(label, p, false, p === settings.provider);
    }),
  );
  $<HTMLSelectElement>('target').value = settings.targetLang;
  document.querySelectorAll<HTMLButtonElement>('.seg button').forEach((b) =>
    b.setAttribute('aria-checked', String(b.dataset.mode === settings.displayMode)),
  );
  const always = $<HTMLInputElement>('always');
  always.checked = !!origin && settings.autoTranslateSites.includes(origin);
  always.disabled = !origin;
  $('alwaysRow').hidden = !origin;

  // notices
  const notice = $('notice');
  const action = $<HTMLButtonElement>('noticeAction');
  if (restricted) {
    notice.hidden = false;
    $('noticeText').textContent = t('restrictedPage');
    action.hidden = true;
  } else if (settings.provider === 'custom' && !customReady()) {
    notice.hidden = false;
    $('noticeText').textContent = t('customNotConfigured');
    action.hidden = false;
    action.textContent = t('openSettings');
    action.onclick = () => void chrome.runtime.openOptionsPage();
  } else if (keys && PROVIDERS[settings.provider].keyRequired && !keys[settings.provider].set) {
    notice.hidden = false;
    $('noticeText').textContent = t('keyMissing');
    action.hidden = false;
    action.textContent = t('openSettings');
    action.onclick = () => void chrome.runtime.openOptionsPage();
  } else {
    notice.hidden = true;
  }

  const btn = $<HTMLButtonElement>('toggle');
  btn.disabled = restricted || tabId === undefined;
  btn.classList.toggle('active', !!status?.active);
  $('toggleLabel').textContent = t(status?.active ? 'showOriginalPage' : 'translatePage');

  const progress = $('progress');
  if (status?.active && status.total > 0) {
    progress.hidden = false;
    const finished = status.done + status.failed;
    $('progressBar').style.width = `${Math.round((finished / status.total) * 100)}%`;
    $('progressText').textContent =
      status.pending > 0 ? t('progressText', [String(status.done), String(status.total)]) : t('progressDone', String(status.done));
  } else {
    progress.hidden = true;
  }
}

/** "This month ≈ $0.42" (or the token count when no model has a known price). */
function renderUsage(u: UsageData): void {
  const el = $<HTMLButtonElement>('usage');
  const sum = summarize(u.months[monthKey()]);
  const locale = chrome.i18n.getUILanguage();
  el.hidden = !sum.priced && !sum.tokens;
  el.textContent = sum.priced ? t('popupUsage', formatUsd(sum.cost, locale)) : t('popupUsageTokens', formatTokens(sum.tokens, locale));
}

function customReady(): boolean {
  return !!settings.customBaseUrl && !!settings.models.custom;
}

async function refreshStatus(): Promise<void> {
  if (tabId === undefined || restricted) return;
  const r = await send<TabStatus | null>({ t: 'tabStatus', tabId });
  status = r.ok ? r.data : null;
  render();
}

async function onToggle(): Promise<void> {
  if (tabId === undefined) return;
  const r = await send<TabStatus>({ t: 'toggleTab', tabId, action: status?.active ? 'stop' : 'start' });
  if (!r.ok) {
    if (r.code === 'restricted') restricted = true;
  } else {
    status = r.data;
  }
  render();
}

async function onAlwaysChange(): Promise<void> {
  const always = $<HTMLInputElement>('always');
  if (!origin) return;
  const pattern = `${origin}/*`;
  if (always.checked) {
    // Must be the first await: permission prompts need the click's user gesture.
    const granted = await chrome.permissions.request({ origins: [pattern] });
    if (!granted) {
      always.checked = false;
      return;
    }
    const s = await getSettings();
    await updateSettings({ autoTranslateSites: [...new Set([...s.autoTranslateSites, origin])] });
    if (!status?.active && tabId !== undefined) await onToggle();
  } else {
    const s = await getSettings();
    await updateSettings({ autoTranslateSites: s.autoTranslateSites.filter((o) => o !== origin) });
    if (!s.autoAllForeign) await chrome.permissions.remove({ origins: [pattern] }).catch(() => false);
  }
}

void init();
