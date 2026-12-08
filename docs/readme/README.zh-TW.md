# FastTranslate

[English](../../README.md) · [日本語](README.ja.md) · [简体中文](README.zh-CN.md) · **繁體中文** · [한국어](README.ko.md) · [Español](README.es.md) · [Français](README.fr.md) · [Deutsch](README.de.md) · [Português (Brasil)](README.pt-BR.md)

使用你自己的 API 金鑰，在 Chrome 中快速、私密地即時翻譯網頁。

支援 **Claude**、**OpenAI** 以及任何 **OpenAI 相容 API**（Ollama、LM Studio、OpenRouter 等）。

<a href="https://chromewebstore.google.com/detail/kondihaplkgdhidpgaaejhndikbaejbo"><img src="../assets/chrome-web-store-badge.png" alt="Available in the Chrome Web Store" height="58"></a>

<img src="../../store/images/en/01-translate.png" alt="FastTranslate" width="720">

## 安裝

1. 從 [Chrome 線上應用程式商店](https://chromewebstore.google.com/detail/kondihaplkgdhidpgaaejhndikbaejbo) 安裝。
2. 在擴充功能的設定中加入 API 金鑰（或本機 LLM 的 URL），然後按 **Test**。

手動安裝：從 [Releases](https://github.com/tattsun/fasttranslate/releases) 下載 zip 並解壓縮，在 `chrome://extensions` 啟用 **開發人員模式**，點選 **載入未封裝項目** 並選擇該資料夾。

## 使用方式

- **Alt+A** — 翻譯頁面 / 顯示原文
- **Alt+S** — 翻譯選取的文字
- **Alt+Shift+S** — 將選取的文字替換為譯文（輸入框中也能使用）
- 在工具列彈出視窗中切換語言、引擎，以及顯示方式（僅譯文 / 雙語對照）。
- 設定 → **自訂指令與詞彙表** — 指定語氣或領域，並固定詞彙的譯法（或保留原文不翻譯）。
- 設定 → **用量** — 依模型顯示 Token 數和預估費用，只在這部裝置上統計。

## 引擎

| 引擎 | 預設模型 |
| --- | --- |
| Claude | `claude-haiku-5-5` |
| OpenAI | `gpt-6-luna` |
| OpenAI 相容 / 本機 | 任意（例如 Ollama `http://localhost:11434/v1`） |

Ollama：請以 `OLLAMA_ORIGINS='chrome-extension://*' ollama serve` 啟動。

## 安全性

- API 金鑰會在你的裝置上加密儲存，只會傳送給你選擇的服務供應商。
- 只傳送你要翻譯的頁面中可見的文字——不傳送 URL、Cookie，也沒有遙測。
- 翻譯頁面時會略過輸入欄位、程式碼和可編輯區域；譯文以純文字插入。
- [隱私權政策（英文）](../../PRIVACY.md)

## 開發

```bash
npm ci
npm test            # 單元測試
npm run test:e2e    # 在 Chromium 中載入擴充功能，以模擬 API 進行端對端測試
npm run build       # → dist/
```

發佈：推送形如 `v1.2.3` 的標籤，CI 會自動測試、打包 zip 並建立 GitHub Release。
