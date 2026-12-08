# FastTranslate

[English](../../README.md) · [日本語](README.ja.md) · **简体中文** · [繁體中文](README.zh-TW.md) · [한국어](README.ko.md) · [Español](README.es.md) · [Français](README.fr.md) · [Deutsch](README.de.md) · [Português (Brasil)](README.pt-BR.md)

使用你自己的 API 密钥，在 Chrome 中快速、私密地实时翻译网页。

支持 **Claude**、**OpenAI** 以及任何 **OpenAI 兼容 API**（Ollama、LM Studio、OpenRouter 等）。

<a href="https://chromewebstore.google.com/detail/kondihaplkgdhidpgaaejhndikbaejbo"><img src="../assets/chrome-web-store-badge.png" alt="Available in the Chrome Web Store" height="58"></a>

<img src="../../store/images/en/01-translate.png" alt="FastTranslate" width="720">

## 安装

1. 从 [Chrome 应用商店](https://chromewebstore.google.com/detail/kondihaplkgdhidpgaaejhndikbaejbo) 安装。
2. 在扩展的设置中添加 API 密钥（或本地 LLM 的 URL），然后点击 **Test**。

手动安装：从 [Releases](https://github.com/tattsun/fasttranslate/releases) 下载 zip 并解压，在 `chrome://extensions` 中开启 **开发者模式**，点击 **加载已解压的扩展程序** 并选择该文件夹。

## 使用

- **Alt+A** — 翻译页面 / 显示原文
- **Alt+S** — 翻译所选文本
- **Alt+Shift+S** — 将所选文本替换为译文（输入框中也可使用）
- 在工具栏弹出窗口中切换语言、引擎以及显示方式（仅译文 / 双语对照）。
- 设置 → **自定义指令与术语表** — 指定语气或领域，并固定术语的译法（或保留原文不翻译）。
- 设置 → **用量** — 按模型显示 Token 数和预估费用，仅在本设备上统计。

## 引擎

| 引擎 | 默认模型 |
| --- | --- |
| Claude | `claude-haiku-5-5` |
| OpenAI | `gpt-6-luna` |
| OpenAI 兼容 / 本地 | 任意（例如 Ollama `http://localhost:11434/v1`） |

Ollama：请使用 `OLLAMA_ORIGINS='chrome-extension://*' ollama serve` 启动。

## 安全

- API 密钥在你的设备上加密保存，只会发送给你选择的服务商。
- 只发送你要翻译的页面中可见的文本——不发送 URL、Cookie，也没有遥测。
- 翻译页面时会跳过输入框、代码和可编辑区域；译文以纯文本形式插入。
- [隐私政策（英文）](../../PRIVACY.md)

## 开发

```bash
npm ci
npm test            # 单元测试
npm run test:e2e    # 在 Chromium 中加载扩展，使用模拟 API 进行端到端测试
npm run build       # → dist/
```

发布：推送形如 `v1.2.3` 的标签，CI 会自动测试、打包 zip 并创建 GitHub Release。
