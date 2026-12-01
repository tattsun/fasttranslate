# Privacy Policy — FastTranslate

[日本語](docs/privacy/PRIVACY.ja.md)

_Last updated: December 1, 2026_

FastTranslate is a browser extension that translates web pages using an AI provider **you** choose, with **your own** API key. It has no servers of its own.

## What is processed, and where it goes

| Data | When | Where it goes |
| --- | --- | --- |
| Visible text of a page, or the text you selected — together with your custom translation instructions and the glossary terms that occur in that text, if you set any | Only when you translate (button, shortcut, context menu, or a site/setting you enabled for automatic translation) | Directly from your browser to the provider you configured: Anthropic, OpenAI, or an OpenAI-compatible endpoint you entered (which can run on your own computer). Used only to produce the translation. |
| Your API key | When a translation request is made | Sent only to the provider it belongs to, as authentication. Stored on your device, encrypted (AES-256-GCM with a non-exportable key). |
| Settings and translated text (cache) | While you use the extension | Stored only on your device. The cache expires after 14 days, can be turned off or cleared in the settings, and is never written to disk in incognito windows. |
| Usage counters (number of requests and tokens per month and model) | After each translation request | Stored only on your device, to show your usage and an estimated cost in the settings. They contain no page text, URLs or times of individual requests, are kept for 13 months, and can be reset in the settings. |

The extension does **not** send page URLs, titles, cookies, or browsing history. When translating a page it skips form fields, password fields, editable areas, and code blocks; such text is only sent if you select it yourself and ask for it to be translated.

## What we do not do

- No data is sent to the developer or to any server operated by the developer.
- No analytics, telemetry, advertising, or tracking.
- Data is not sold, and not transferred to anyone other than the translation provider you select, for the single purpose of translation.
- Data is not used for creditworthiness or lending decisions, or for any purpose unrelated to translation.

The use of information received by this extension adheres to the [Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/policies), including the Limited Use requirements.

## Third-party providers

Text you translate is processed by the provider you choose, under that provider's own terms and privacy policy:

- Anthropic — <https://www.anthropic.com/legal/privacy>
- OpenAI — <https://openai.com/policies/privacy-policy> (requests are sent with `store: false`)
- A custom OpenAI-compatible endpoint — governed by whoever operates it. A local server keeps the text on your machine.

## Your choices

- Delete your API key or clear the translation cache at any time in the extension's settings.
- Uninstalling the extension removes all data it stored on your device.

## Changes and contact

Changes to this policy will be published on this page. Questions: <https://github.com/tattsun/fasttranslate/issues>
