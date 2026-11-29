# FastTranslate

[日本語](README.ja.md)

Fast, private, real-time page translation for Chrome — with your own API key.

Works with **Claude**, **OpenAI**, or any **OpenAI-compatible API** (Ollama, LM Studio, OpenRouter…).

## Install

1. Download `fasttranslate-<version>.zip` from [Releases](../../releases) and unzip it
   (or build it yourself: `npm ci && npm run build` → `dist/`).
2. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, pick the folder.
3. In the extension's settings, add an API key (or a local LLM URL) and press **Test**.

## Use

- **Alt+A** — translate the page / show the original
- **Alt+S** — translate the selected text
- The toolbar popup switches language, engine, and Replace / Bilingual display.

## Engines

| Engine | Default model |
| --- | --- |
| Claude | `claude-haiku-5-5` |
| OpenAI | `gpt-6-luna` |
| OpenAI-compatible / local | any (e.g. Ollama `http://localhost:11434/v1`) |

Ollama: start it with `OLLAMA_ORIGINS='chrome-extension://*' ollama serve`.

## Security

- API keys are encrypted on your device and never leave it except to the provider you chose.
- Only the visible text of pages you translate is sent — no URLs, cookies, or telemetry.
- Inputs, code, and editable areas are never read; translations are inserted as plain text.

## Development

```bash
npm ci
npm test            # unit tests
npm run test:e2e    # extension in Chromium against a mock API
npm run build       # → dist/
```

Releases: push a tag like `v1.2.3`. CI tests, packages the zip, and publishes a GitHub release.
