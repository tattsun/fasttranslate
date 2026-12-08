# FastTranslate

[English](../../README.md) · [日本語](README.ja.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [한국어](README.ko.md) · [Español](README.es.md) · [Français](README.fr.md) · [Deutsch](README.de.md) · **Português (Brasil)**

Tradução de páginas em tempo real para o Chrome, rápida e privada, com a sua própria chave de API.

Funciona com **Claude**, **OpenAI** ou qualquer **API compatível com OpenAI** (Ollama, LM Studio, OpenRouter…).

<a href="https://chromewebstore.google.com/detail/kondihaplkgdhidpgaaejhndikbaejbo"><img src="../assets/chrome-web-store-badge.png" alt="Available in the Chrome Web Store" height="58"></a>

<img src="../../store/images/en/01-translate.png" alt="FastTranslate" width="720">

## Instalação

1. Instale pela [Chrome Web Store](https://chromewebstore.google.com/detail/kondihaplkgdhidpgaaejhndikbaejbo).
2. Nas configurações da extensão, adicione uma chave de API (ou a URL de um LLM local) e clique em **Test**.

Instalação manual: baixe o zip em [Releases](https://github.com/tattsun/fasttranslate/releases), descompacte, ative o **Modo do desenvolvedor** em `chrome://extensions` e use **Carregar sem compactação**.

## Uso

- **Alt+A** — traduzir a página / mostrar o original
- **Alt+S** — traduzir o texto selecionado
- **Alt+Shift+S** — substituir o texto selecionado pela tradução (também em campos de texto)
- O pop-up da barra de ferramentas alterna idioma, mecanismo e exibição (Substituir / Bilíngue).
- Configurações → **Instruções personalizadas e glossário** — defina o tom ou o assunto e fixe como certos termos são traduzidos (ou mantenha-os sem tradução).
- Configurações → **Uso** — tokens e custo estimado por modelo, contabilizados apenas no seu dispositivo.

## Mecanismos

| Mecanismo | Modelo padrão |
| --- | --- |
| Claude | `claude-haiku-5-5` |
| OpenAI | `gpt-6-luna` |
| Compatível com OpenAI / local | qualquer um (ex.: Ollama `http://localhost:11434/v1`) |

Ollama: inicie com `OLLAMA_ORIGINS='chrome-extension://*' ollama serve`.

## Segurança

- As chaves de API são criptografadas no seu dispositivo e enviadas apenas ao provedor escolhido.
- Só o texto visível das páginas que você traduz é enviado — sem URLs, cookies ou telemetria.
- A tradução de páginas ignora campos de formulário, código e áreas editáveis; as traduções são inseridas como texto simples.
- [Política de privacidade (em inglês)](../../PRIVACY.md)

## Desenvolvimento

```bash
npm ci
npm test            # testes unitários
npm run test:e2e    # a extensão no Chromium com uma API simulada
npm run build       # → dist/
```

Versões: envie uma tag como `v1.2.3`. A CI testa, empacota o zip e publica uma GitHub Release.
