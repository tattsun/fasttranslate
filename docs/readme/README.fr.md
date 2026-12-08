# FastTranslate

[English](../../README.md) · [日本語](README.ja.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [한국어](README.ko.md) · [Español](README.es.md) · **Français** · [Deutsch](README.de.md) · [Português (Brasil)](README.pt-BR.md)

Traduction de pages en temps réel pour Chrome, rapide et confidentielle, avec votre propre clé d’API.

Compatible avec **Claude**, **OpenAI** ou toute **API compatible OpenAI** (Ollama, LM Studio, OpenRouter…).

<a href="https://chromewebstore.google.com/detail/kondihaplkgdhidpgaaejhndikbaejbo"><img src="../assets/chrome-web-store-badge.png" alt="Available in the Chrome Web Store" height="58"></a>

<img src="../../store/images/en/01-translate.png" alt="FastTranslate" width="720">

## Installation

1. Installez-la depuis le [Chrome Web Store](https://chromewebstore.google.com/detail/kondihaplkgdhidpgaaejhndikbaejbo).
2. Dans les paramètres de l’extension, ajoutez une clé d’API (ou l’URL d’un LLM local) puis cliquez sur **Test**.

Installation manuelle : téléchargez le zip depuis [Releases](https://github.com/tattsun/fasttranslate/releases), décompressez-le, activez le **Mode développeur** dans `chrome://extensions` puis utilisez **Charger l’extension non empaquetée**.

## Utilisation

- **Alt+A** — traduire la page / afficher l’original
- **Alt+S** — traduire le texte sélectionné
- **Alt+Shift+S** — remplacer le texte sélectionné par sa traduction (aussi dans les champs de saisie)
- La fenêtre de la barre d’outils permet de changer de langue, de moteur et d’affichage (Remplacer / Bilingue).
- Paramètres → **Instructions personnalisées et glossaire** — précisez le ton ou le domaine, et fixez la traduction de certains termes (ou laissez-les non traduits).
- Paramètres → **Consommation** — jetons et coût estimé par modèle, comptés uniquement sur votre appareil.

## Moteurs

| Moteur | Modèle par défaut |
| --- | --- |
| Claude | `claude-haiku-5-5` |
| OpenAI | `gpt-6-luna` |
| Compatible OpenAI / local | au choix (ex. Ollama `http://localhost:11434/v1`) |

Ollama : lancez-le avec `OLLAMA_ORIGINS='chrome-extension://*' ollama serve`.

## Sécurité

- Les clés d’API sont chiffrées sur votre appareil et ne sont envoyées qu’au fournisseur choisi.
- Seul le texte visible des pages que vous traduisez est envoyé — ni URL, ni cookies, ni télémétrie.
- La traduction d’une page ignore les champs de saisie, le code et les zones modifiables ; les traductions sont insérées en texte brut.
- [Politique de confidentialité (en anglais)](../../PRIVACY.md)

## Développement

```bash
npm ci
npm test            # tests unitaires
npm run test:e2e    # l’extension dans Chromium avec une API simulée
npm run build       # → dist/
```

Versions : poussez un tag comme `v1.2.3`. La CI teste, crée le zip et publie une GitHub Release.
