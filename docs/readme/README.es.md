# FastTranslate

[English](../../README.md) · [日本語](README.ja.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [한국어](README.ko.md) · **Español** · [Français](README.fr.md) · [Deutsch](README.de.md) · [Português (Brasil)](README.pt-BR.md)

Traducción de páginas en tiempo real para Chrome, rápida y privada, con tu propia clave de API.

Funciona con **Claude**, **OpenAI** o cualquier **API compatible con OpenAI** (Ollama, LM Studio, OpenRouter…).

<a href="https://chromewebstore.google.com/detail/kondihaplkgdhidpgaaejhndikbaejbo"><img src="../assets/chrome-web-store-badge.png" alt="Available in the Chrome Web Store" height="58"></a>

<img src="../../store/images/en/01-translate.png" alt="FastTranslate" width="720">

## Instalación

1. Instálala desde la [Chrome Web Store](https://chromewebstore.google.com/detail/kondihaplkgdhidpgaaejhndikbaejbo).
2. En los ajustes de la extensión, añade una clave de API (o la URL de un LLM local) y pulsa **Test**.

Instalación manual: descarga el zip desde [Releases](https://github.com/tattsun/fasttranslate/releases), descomprímelo, activa el **Modo de desarrollador** en `chrome://extensions` y usa **Cargar descomprimida**.

## Uso

- **Alt+A** — traducir la página / ver el original
- **Alt+S** — traducir el texto seleccionado
- **Alt+Shift+S** — reemplazar el texto seleccionado por su traducción (también en campos de texto)
- La ventana emergente de la barra de herramientas cambia el idioma, el motor y la vista (Reemplazar / Bilingüe).
- Configuración → **Instrucciones personalizadas y glosario** — indica el tono o el tema, y fija cómo se traducen ciertos términos (o déjalos sin traducir).
- Configuración → **Uso** — tokens y costo estimado por modelo, contabilizados solo en tu dispositivo.

## Motores

| Motor | Modelo predeterminado |
| --- | --- |
| Claude | `claude-haiku-5-5` |
| OpenAI | `gpt-6-luna` |
| Compatible con OpenAI / local | cualquiera (p. ej. Ollama `http://localhost:11434/v1`) |

Ollama: inícialo con `OLLAMA_ORIGINS='chrome-extension://*' ollama serve`.

## Seguridad

- Las claves de API se cifran en tu dispositivo y solo se envían al proveedor que elijas.
- Solo se envía el texto visible de las páginas que traduces: ni URL, ni cookies, ni telemetría.
- Al traducir una página se omiten los campos de formulario, el código y las áreas editables; las traducciones se insertan como texto plano.
- [Política de privacidad (en inglés)](../../PRIVACY.md)

## Desarrollo

```bash
npm ci
npm test            # pruebas unitarias
npm run test:e2e    # la extensión en Chromium contra una API simulada
npm run build       # → dist/
```

Versiones: publica una etiqueta como `v1.2.3`. La CI ejecuta las pruebas, empaqueta el zip y crea una GitHub Release.
