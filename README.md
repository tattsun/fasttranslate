# FastTranslate — BYOK リアルタイム翻訳 Chrome 拡張

自分の API キー（BYOK）で、Web ページを **高速・快適・安全** にリアルタイム翻訳する Chrome 拡張機能です。

- **Claude**（既定: `claude-haiku-5-5`）
- **OpenAI / ChatGPT**（既定: `gpt-6-luna`）
- **OpenAI 互換 API / ローカル LLM**（Ollama・LM Studio・llama.cpp・vLLM・OpenRouter・Groq・Gemini など）

## インストール

```bash
npm install
npm run build          # → dist/
```

1. `chrome://extensions` を開き、右上の「デベロッパーモード」をオン
2. 「パッケージ化されていない拡張機能を読み込む」→ `dist/` を選択
3. 拡張機能の設定画面で API キー（またはローカル LLM の URL）を登録 →「テスト」で疎通確認

## 使い方

| 操作 | 方法 |
| --- | --- |
| ページを翻訳 / 原文に戻す | ツールバーのボタン、**Alt+A**、または右クリック |
| 選択したテキストを翻訳 | 選択して **Alt+S**、または右クリック「『…』を翻訳」 |
| 表示モード | **置き換え** / **原文と併記**（ポップアップで切替） |
| このサイトを常に翻訳 | ポップアップのスイッチ（そのサイトだけにアクセス許可を求めます） |
| 外国語ページをすべて自動翻訳 | 設定画面（既定オフ。全サイトへのアクセス許可が必要） |

ショートカットは `chrome://extensions/shortcuts` で変更できます。

## ローカル LLM / OpenAI 互換 API

設定画面の「OpenAI互換 / ローカルLLM」で **ベースURL**・**モデル名**・（必要なら）**APIキー** を設定します。保存時に、そのサーバー（オリジン）だけへのアクセス許可を求めます。

| サーバー | ベースURL の例 |
| --- | --- |
| Ollama | `http://localhost:11434/v1` |
| LM Studio | `http://localhost:1234/v1` |
| llama.cpp server | `http://localhost:8080/v1` |
| vLLM | `http://localhost:8000/v1` |
| OpenRouter | `https://openrouter.ai/api/v1` |

- **Ollama** は拡張機能からの接続を拒否する（403）ため、`OLLAMA_ORIGINS=chrome-extension://*` を設定して起動してください。
  例: `OLLAMA_ORIGINS='chrome-extension://*' ollama serve`
- 推論モデルが出力する `<think>…</think>` は自動で除去します。
- LAN 上の別マシンへの `http://` 接続は暗号化されないため、設定画面に警告を表示します。

## 速さの仕組み

- **画面に見えている部分から翻訳**: IntersectionObserver で、ビューポートとその前後だけを送ります。スクロールに合わせて先読みします。
- **ストリーミング反映**: 応答をストリームで受け取り、1 段落ぶん届いた時点でページに反映します。
- **並列化**: 画面内の文章を空いているリクエスト枠（既定 6 本）に均等に分けて、同時に完了させます。
- **重複排除**: ページ内の同じ文字列（「返信」ボタンなど）は 1 回だけ送ります。
- **キャッシュ**: メモリと端末内 IndexedDB に保存します（14 日）。再訪問はネットワークなしで即時に反映されます。
- **推論オフ**: Haiku 5.5 は `thinking: disabled` + `effort: low`、GPT-6 Luna は `reasoning.effort: none` で呼び出します。
- **既に翻訳先の言語の文は送らない**: 文字種の判定と、Chrome 内蔵の言語判定で除外します。
- **書き込み中の段落は待つ**: チャット UI のようにトークン単位で伸びる段落は、止まってから 1 回だけ翻訳します。

### 実測値（実 API、`claude-haiku-5-5`、英語記事 → 日本語、25 段落）

| | 時間 |
| --- | --- |
| 最初の訳文が表示されるまで | 約 1.0 秒 |
| 画面内すべて（並列 5 / 8） | 2.4 秒 / 1.7〜2.0 秒 |
| スクロール後の下部 | 約 1.2 秒 |
| 再訪問（キャッシュ） | 約 0.08 秒 |

## セキュリティとプライバシー

| 対策 | 内容 |
| --- | --- |
| API キーの暗号化 | AES-256-GCM で暗号化して保存します。鍵は **取り出し不可（non-extractable）** の CryptoKey として拡張機能専用の IndexedDB にあり、Web ページやコンテンツスクリプトからは到達できません。 |
| キーに触れるのはバックグラウンドだけ | 復号と API 呼び出しは Service Worker だけが行います。UI にキーを返すことはなく、表示するのは末尾 4 文字だけです。 |
| メモリのみモード | ブラウザを閉じると消える保管方法を選べます（`chrome.storage.session`、信頼されたコンテキストのみ）。 |
| 最小権限 | 既定は `activeTab` だけで、クリックやショートカットで操作したタブにだけ触れます。自動翻訳はサイト単位の許可、ローカル LLM はそのオリジンだけを許可します。 |
| 外部からの通信を拒否 | `externally_connectable` を空にしています。特権メッセージ（キー設定など）は拡張機能のページからのみ受け付けます。 |
| XSS 対策 | モデル出力を HTML として解釈しません。独自の `<gN>` / `<xN/>` マーカーだけを解析し、残りはテキストノードとして書き込みます。 |
| ページを壊さない | 要素の移動・削除はせず、テキストノードの値だけを書き換えます。React などのフレームワーク管理下でも壊れにくく、「原文」で完全に元に戻ります。 |
| 送らないもの | パスワード欄・入力欄・`textarea`・`contenteditable`・`code` / `pre`・`translate="no"`・`.notranslate`。URL・Cookie・ページタイトルも送りません。 |
| プロンプトインジェクション | ページ本文を「信頼できない翻訳対象」として扱うよう指示しています。出力はページ内テキストにしか反映されないため、影響範囲が限られます。 |
| 第三者送信なし | テレメトリや自前サーバーはありません。通信先は選択したプロバイダだけです。OpenAI へは `store: false` で送信します。 |
| シークレットモード | 翻訳キャッシュをディスクに書き込みません。 |
| 拡張機能ページの CSP | `script-src 'self'`・`object-src 'none'` などで、同梱スクリプト以外は実行できません。 |

> 注: ローカル / 任意の OpenAI 互換サーバーに接続するため、拡張機能ページの `connect-src` は `https: http:` にしています。実際にどこへ送るかは、ユーザーが設定したエンドポイントと、オリジン単位のアクセス許可で決まります。

## 開発

```bash
npm run typecheck   # TypeScript
npm test            # ユニットテスト（分割・書き戻し・ストリーム解析・言語判定など）
npm run test:e2e    # 実際の Chromium に拡張を読み込み、モック API で E2E（22 項目）
FT_ANTHROPIC_KEY=sk-ant-... npm run test:real   # 実 API でのライブ確認（数セント程度）
npm run build       # 本番ビルド → dist/
npm run package     # dist を zip 化
```

```
src/
  background/   Service Worker: キー管理(secrets)・キャッシュ・プロンプト・プロバイダ(Anthropic/OpenAI/互換)・バッチ翻訳
  content/      ページ側: 分割(segmenter)・書き戻し(apply)・スケジューラ・言語判定・UI(閉じた Shadow DOM)
  popup/ options/ shared/
scripts/        ビルド（manifest・_locales 生成）、アイコン生成
test/unit, test/e2e
```

## 制限事項

- 翻訳対象はトップフレームと、open な Shadow DOM です。別オリジンの iframe、closed Shadow DOM、canvas、PDF ビューアは対象外です。
- OpenAI と OpenAI 互換の経路は、モックサーバーで E2E 検証済みです（実 API キーでの検証は Claude のみ）。
