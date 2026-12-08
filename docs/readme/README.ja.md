# FastTranslate

[English](../../README.md) · **日本語** · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [한국어](README.ko.md) · [Español](README.es.md) · [Français](README.fr.md) · [Deutsch](README.de.md) · [Português (Brasil)](README.pt-BR.md)

自分の API キーで使う、高速・安全な Chrome 用リアルタイム翻訳。

**Claude**・**OpenAI**・**OpenAI 互換 API**（Ollama・LM Studio・OpenRouter など）に対応しています。

<a href="https://chromewebstore.google.com/detail/kondihaplkgdhidpgaaejhndikbaejbo"><img src="../assets/chrome-web-store-badge.png" alt="Available in the Chrome Web Store" height="58"></a>

<img src="../../store/images/ja/01-translate.png" alt="FastTranslate" width="720">

## インストール

1. [Chrome ウェブストア](https://chromewebstore.google.com/detail/kondihaplkgdhidpgaaejhndikbaejbo) からインストールします。
2. 拡張機能の設定で API キー（またはローカル LLM の URL）を登録し、**テスト** を押します。

手動でインストールする場合: [Releases](https://github.com/tattsun/fasttranslate/releases) から zip をダウンロードして展開し、`chrome://extensions` で **デベロッパーモード** をオンにして **パッケージ化されていない拡張機能を読み込む** から選びます。

## 使い方

- **Alt+A** — ページを翻訳 / 原文に戻す
- **Alt+S** — 選択したテキストを翻訳
- **Alt+Shift+S** — 選択したテキストを訳文で置き換え（入力欄でも使えます）
- ツールバーのポップアップで、言語・エンジン・表示（置き換え / 原文と併記）を切り替えられます。
- 設定 → **翻訳のカスタマイズ** — 口調や分野を指示したり、用語の訳し方を固定（または翻訳しない）したりできます。
- 設定 → **使用量** — モデルごとのトークン数と概算料金を、この端末内だけで集計して表示します。

## エンジン

| エンジン | 既定モデル |
| --- | --- |
| Claude | `claude-haiku-5-5` |
| OpenAI | `gpt-6-luna` |
| OpenAI 互換 / ローカル | 任意（例: Ollama `http://localhost:11434/v1`） |

Ollama は `OLLAMA_ORIGINS='chrome-extension://*' ollama serve` で起動してください。

## セキュリティ

- API キーは端末内で暗号化して保存します。送信先は選んだプロバイダだけです。
- 送るのは翻訳するページの表示中のテキストだけです（URL・Cookie・利用統計は送りません）。
- ページ翻訳では入力欄・コード・編集可能な領域を対象外にします。翻訳はプレーンテキストとして挿入します。
- [プライバシーポリシー](../privacy/PRIVACY.ja.md)

## 開発

```bash
npm ci
npm test            # ユニットテスト
npm run test:e2e    # Chromium に拡張を読み込み、モック API で E2E
npm run build       # → dist/
```

リリース: `v1.2.3` のようなタグを push すると、CI がテスト・zip 化・GitHub Release 作成まで行います。
