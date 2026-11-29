# FastTranslate

[English](../../README.md) · [日本語](README.ja.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [한국어](README.ko.md) · [Español](README.es.md) · [Français](README.fr.md) · **Deutsch** · [Português (Brasil)](README.pt-BR.md)

Schnelle, private Echtzeit-Übersetzung von Webseiten für Chrome – mit deinem eigenen API-Schlüssel.

Funktioniert mit **Claude**, **OpenAI** oder jeder **OpenAI-kompatiblen API** (Ollama, LM Studio, OpenRouter …).

## Installation

1. Lade `fasttranslate-<version>.zip` unter [Releases](https://github.com/tattsun/fasttranslate/releases) herunter und entpacke es
   (oder baue es selbst: `npm ci && npm run build` → `dist/`).
2. Öffne `chrome://extensions`, aktiviere den **Entwicklermodus**, klicke auf **Entpackte Erweiterung laden** und wähle den Ordner.
3. Trage in den Einstellungen der Erweiterung einen API-Schlüssel (oder die URL eines lokalen LLM) ein und klicke auf **Test**.

## Bedienung

- **Alt+A** — Seite übersetzen / Original anzeigen
- **Alt+S** — markierten Text übersetzen
- Im Popup der Symbolleiste wechselst du Sprache, Engine und Darstellung (Replace / Bilingual).

## Engines

| Engine | Standardmodell |
| --- | --- |
| Claude | `claude-haiku-5-5` |
| OpenAI | `gpt-6-luna` |
| OpenAI-kompatibel / lokal | beliebig (z. B. Ollama `http://localhost:11434/v1`) |

Ollama: starte es mit `OLLAMA_ORIGINS='chrome-extension://*' ollama serve`.

## Sicherheit

- API-Schlüssel werden auf deinem Gerät verschlüsselt und nur an den gewählten Anbieter gesendet.
- Gesendet wird nur der sichtbare Text der Seiten, die du übersetzt – keine URLs, keine Cookies, keine Telemetrie.
- Beim Übersetzen einer Seite werden Eingabefelder, Code und bearbeitbare Bereiche übersprungen; Übersetzungen werden als reiner Text eingefügt.
- [Datenschutzerklärung (Englisch)](../../PRIVACY.md)

## Entwicklung

```bash
npm ci
npm test            # Unit-Tests
npm run test:e2e    # Erweiterung in Chromium gegen eine Mock-API
npm run build       # → dist/
```

Releases: Pushe einen Tag wie `v1.2.3`. Die CI testet, packt das ZIP und veröffentlicht ein GitHub-Release.
