# FastTranslate

[English](../../README.md) · [日本語](README.ja.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [한국어](README.ko.md) · [Español](README.es.md) · [Français](README.fr.md) · **Deutsch** · [Português (Brasil)](README.pt-BR.md)

Schnelle, private Echtzeit-Übersetzung von Webseiten für Chrome – mit deinem eigenen API-Schlüssel.

Funktioniert mit **Claude**, **OpenAI** oder jeder **OpenAI-kompatiblen API** (Ollama, LM Studio, OpenRouter …).

<a href="https://chromewebstore.google.com/detail/kondihaplkgdhidpgaaejhndikbaejbo"><img src="../assets/chrome-web-store-badge.png" alt="Available in the Chrome Web Store" height="58"></a>

<img src="../../store/images/en/01-translate.png" alt="FastTranslate" width="720">

## Installation

1. Installiere sie aus dem [Chrome Web Store](https://chromewebstore.google.com/detail/kondihaplkgdhidpgaaejhndikbaejbo).
2. Trage in den Einstellungen der Erweiterung einen API-Schlüssel (oder die URL eines lokalen LLM) ein und klicke auf **Test**.

Manuelle Installation: Lade das ZIP unter [Releases](https://github.com/tattsun/fasttranslate/releases) herunter, entpacke es, aktiviere in `chrome://extensions` den **Entwicklermodus** und nutze **Entpackte Erweiterung laden**.

## Bedienung

- **Alt+A** — Seite übersetzen / Original anzeigen
- **Alt+S** — markierten Text übersetzen
- **Alt+Shift+S** — markierten Text durch die Übersetzung ersetzen (auch in Textfeldern)
- Im Popup der Symbolleiste wechselst du Sprache, Engine und Darstellung (Ersetzen / Zweisprachig).
- Einstellungen → **Eigene Anweisungen und Glossar** — Ton oder Fachgebiet vorgeben und festlegen, wie Begriffe übersetzt werden (oder dass sie unübersetzt bleiben).
- Einstellungen → **Nutzung** — Tokens und geschätzte Kosten pro Modell, nur auf deinem Gerät gezählt.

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
