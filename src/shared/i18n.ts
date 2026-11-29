export function t(key: string, subs?: string | string[]): string {
  return chrome.i18n.getMessage(key, subs) || key;
}

/** Fill [data-i18n], [data-i18n-title], [data-i18n-placeholder] attributes. */
export function localize(root: ParentNode = document): void {
  root.querySelectorAll<HTMLElement>('[data-i18n]').forEach((el) => (el.textContent = t(el.dataset.i18n!)));
  root.querySelectorAll<HTMLElement>('[data-i18n-title]').forEach((el) => {
    el.title = t(el.dataset.i18nTitle!);
    el.setAttribute('aria-label', el.title);
  });
  root.querySelectorAll<HTMLInputElement>('[data-i18n-placeholder]').forEach((el) => (el.placeholder = t(el.dataset.i18nPlaceholder!)));
  document.documentElement.lang = chrome.i18n.getUILanguage();
}

export async function send<T>(msg: unknown): Promise<{ ok: true; data: T } | { ok: false; code: string; message: string }> {
  try {
    return await chrome.runtime.sendMessage(msg);
  } catch (e) {
    return { ok: false, code: 'unknown', message: String((e as Error)?.message ?? e) };
  }
}
