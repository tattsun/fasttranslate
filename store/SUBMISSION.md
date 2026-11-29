# Chrome Web Store 提出キット

[Developer Dashboard](https://chrome.google.com/webstore/devconsole) の入力順に並べています。コードブロックはそのまま貼り付けてください。画像はすべて `store/images/` にあります。

## 0. 提出前に済ませること

- [ ] **プライバシーポリシーを公開 URL にする** — リポジトリを公開すれば `PRIVACY.md` の URL がそのまま使えます（private のままなら Gist などに置く）。
- [ ] **審査用のテストキー** — 上限を低くした Anthropic の API キーを用意します（「5. テスト手順」に貼る）。
- [ ] **トレーダー / 非トレーダーの申告** — Dashboard の Account ページで申告します。
- [ ] **提出用 zip** — GitHub Releases の最新 `fasttranslate-<version>.zip`。

## 1. Package

「Add new item」→ zip をアップロード。

## 2. Store listing

| 項目 | 入力内容 |
| --- | --- |
| Description | 下の英文（日本語の掲載情報には和文） |
| Category | **Tools**（Productivity） |
| Language | English（日本語は掲載情報のローカライズで追加） |
| Store icon | `images/icon-128.png` |
| Screenshots | `images/en/01〜05`（日本語の掲載情報には `images/ja/01〜05`） |
| Small promo tile | `images/en/promo-small-440x280.png`（日本語: `images/ja/…`） |
| Marquee promo tile | `images/en/promo-marquee-1400x560.png`（任意） |
| Homepage URL | `https://github.com/tattsun/fasttranslate`（公開後） |
| Support URL | `https://github.com/tattsun/fasttranslate/issues`（公開後） |
| Mature content | No |

名前と短い説明は manifest（`_locales`）から自動で入ります。

### Description (English)

```text
FastTranslate translates web pages in place, in real time, with an AI model you choose and your own API key. No subscription and no middleman: text goes straight from your browser to your provider.

FAST
• What's on screen is translated first; the rest follows as you scroll
• Results stream in paragraph by paragraph, with requests running in parallel
• Repeated text and revisited pages come from a local cache — instant and free

COMFORTABLE
• The page stays intact: links, bold text, inline code and layout remain where they are
• Replace the text, or show the translation under the original (bilingual mode)
• Alt+A translates the page, Alt+S translates the selected text; the right-click menu works too
• Always translate chosen sites, or every page in a foreign language
• 20 target languages

PRIVATE & SECURE
• Your API key is encrypted on your device and is only sent to the provider you picked
• Only the visible text of pages you translate is sent. No URLs, cookies, analytics or tracking, and no servers of ours
• Page translation skips passwords, form fields, editable areas and code
• Translations are inserted as plain text, never as HTML
• Minimal permissions: it only touches the current tab when you ask

ENGINES
• Anthropic Claude (default: Claude Haiku 5.5)
• OpenAI (default: GPT-6 Luna)
• Any OpenAI-compatible API — including local LLMs (Ollama, LM Studio, llama.cpp, vLLM) and OpenRouter. With a local model, nothing leaves your machine.

You need an API key from Anthropic or OpenAI, or a local / OpenAI-compatible server. Usage is billed by your provider.

Source code: https://github.com/tattsun/fasttranslate
```

### Description（日本語）

```text
FastTranslate は、選んだ AI モデルと自分の API キーで、Web ページをその場でリアルタイムに翻訳する拡張機能です。サブスクリプションも中継サーバーもなく、テキストはブラウザからプロバイダへ直接送られます。

速い
・画面に見えている部分から先に翻訳し、残りはスクロールに合わせて訳します
・段落ごとにストリーミングで反映し、リクエストは並列で処理します
・同じ文や再訪問したページは端末内のキャッシュから即座に表示（API 料金もかかりません）

快適
・ページを壊しません。リンク・太字・インラインコード・レイアウトはそのまま
・本文を置き換える表示と、原文の下に訳文を出す併記表示を切り替え可能
・Alt+A でページ翻訳、Alt+S で選択テキストを翻訳。右クリックメニューからも使えます
・指定したサイトや、外国語のページを自動で翻訳
・翻訳先は 20 言語

安全
・API キーは端末内で暗号化して保存し、選んだプロバイダにだけ送信します
・送るのは翻訳するページの表示中のテキストだけ。URL・Cookie・アクセス解析・トラッキングはなく、開発者のサーバーもありません
・ページ翻訳では、パスワード・入力欄・編集可能な領域・コードを対象外にします
・翻訳結果は HTML ではなくプレーンテキストとして挿入します
・権限は最小限。操作したときに、そのタブにだけアクセスします

対応エンジン
・Anthropic Claude（既定: Claude Haiku 5.5）
・OpenAI（既定: GPT-6 Luna）
・OpenAI 互換 API — Ollama・LM Studio・llama.cpp・vLLM などのローカル LLM や OpenRouter。ローカルモデルならデータは端末の外に出ません

Anthropic か OpenAI の API キー、またはローカル / OpenAI 互換サーバーが必要です。利用料金は各プロバイダから請求されます。

ソースコード: https://github.com/tattsun/fasttranslate
```

> リポジトリを private のままにする場合は、両方の説明文から最後の「Source code / ソースコード」の行を削除してください。

## 3. Privacy

### Single purpose

```text
Translate the text of web pages, and text the user selects, into the user's language using an AI translation provider of the user's choice and the user's own API key.
```

### Permission justifications

**activeTab**
```text
When the user clicks the toolbar button, presses the keyboard shortcut, or uses the context menu, the extension gets temporary access to that tab to read its visible text and insert the translation. It does not access any other tab.
```

**scripting**
```text
Injects the translation content script and its stylesheet into the active tab when the user starts a translation, and registers that script for the specific sites the user has chosen to translate automatically.
```

**storage**
```text
Stores the user's settings (target language, engine, display mode), the user's API key in encrypted form, and an optional local cache of translations, all on the user's device.
```

**contextMenus**
```text
Adds "Translate this page" and "Translate selected text" items to the right-click menu.
```

**Host permissions**
```text
api.anthropic.com and api.openai.com: the text to translate is sent to the AI provider the user selected, authenticated with the user's own API key.

Optional access to sites (*://*/*) is not granted at install. It is requested at runtime, and only after a user action: (1) "Always translate this site" requests that single site's origin; (2) "Translate every foreign-language page automatically" requests all sites so translation can start without a click; (3) configuring a self-hosted or OpenAI-compatible endpoint requests only that endpoint's origin. The user can revoke each of these at any time.
```

### Remote code

**No, I am not using remote code.**

```text
All JavaScript is bundled in the package. Network requests only send text to, and receive text from, the translation API the user selected; responses are inserted as plain text and never executed.
```

### Data usage

チェックする項目:

- [x] **Website content**: 翻訳のため、ページのテキストを選ばれたプロバイダへ送るため
- [x] **Authentication information**: 利用者の API キーを、認証のためプロバイダへ送るため（端末内では暗号化して保存）

ほかの項目（個人を特定できる情報、健康、金融、個人的な通信、位置情報、閲覧履歴、ユーザーのアクティビティ）はチェックしません。

下の 3 つの宣誓はすべてチェックします。
- [x] I do not sell or transfer user data to third parties, outside of the approved use cases
- [x] I do not use or transfer user data for purposes that are unrelated to my item's single purpose
- [x] I do not use or transfer user data to determine creditworthiness or for lending purposes

### Privacy policy URL

```text
https://github.com/tattsun/fasttranslate/blob/main/PRIVACY.md
```

## 4. Distribution

- Payments: **Free**
- Visibility: **Public**（先に動作を確かめたいなら **Unlisted** で公開してから Public に切り替え）
- Regions: **All regions**

## 5. Test instructions

`<TEST_API_KEY>` をテスト用のキーに置き換えて貼ります。

```text
FastTranslate works with the user's own AI provider key. A test key with a small budget is provided below.

Anthropic API key: <TEST_API_KEY>

1. Right-click the toolbar icon > Options. Under "Anthropic (Claude)", paste the key, click Save, then click Test — a sample translation appears.
2. Open any English article (for example https://en.wikipedia.org/wiki/Translation).
3. Click the toolbar icon, choose a target language (e.g. Japanese or Spanish), and click "Translate this page" (or press Alt+A). The page text is replaced with the translation as it streams in; links and formatting are kept. Click "Show original" (or Alt+A) to restore the page.
4. Select some text and press Alt+S (or right-click > Translate "…") to translate only the selection in a popup.
5. Optional: switch the display to "Bilingual" in the popup to show the translation under the original text.

No account or sign-in is required.
```

## 6. Submit for review

「Submit for review」を押します。審査後に自分で公開したい場合は、確認ダイアログのチェックを外します（遅延公開。審査後 30 日以内に公開）。審査は通常数日、長いと数週間かかります。

---

画像の作り直し: `npm run store:assets`（日本語フォントは初回に自動で取得します）
