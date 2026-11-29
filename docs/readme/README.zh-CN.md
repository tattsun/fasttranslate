# FastTranslate

[English](../../README.md) · [日本語](README.ja.md) · **简体中文** · [繁體中文](README.zh-TW.md) · [한국어](README.ko.md) · [Español](README.es.md) · [Français](README.fr.md) · [Deutsch](README.de.md) · [Português (Brasil)](README.pt-BR.md)

使用你自己的 API 密钥，在 Chrome 中快速、私密地实时翻译网页。

支持 **Claude**、**OpenAI** 以及任何 **OpenAI 兼容 API**（Ollama、LM Studio、OpenRouter 等）。

## 安装

1. 从 [Releases](https://github.com/tattsun/fasttranslate/releases) 下载 `fasttranslate-<version>.zip` 并解压
   （或自行构建：`npm ci && npm run build` → `dist/`）。
2. 打开 `chrome://extensions`，开启 **开发者模式**，点击 **加载已解压的扩展程序**，选择该文件夹。
3. 在扩展的设置中添加 API 密钥（或本地 LLM 的 URL），然后点击 **Test**。

## 使用

- **Alt+A** — 翻译页面 / 显示原文
- **Alt+S** — 翻译所选文本
- 在工具栏弹出窗口中切换语言、引擎以及显示方式（Replace / Bilingual）。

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
