# SaferTranslate

## 概要

Chrome翻訳拡張機能（immersivetranslate.com風バイリンガル表示）

## ディレクトリ構成

- `ROADMAP.md` - 開発ロードマップ

## コマンド

- `npm run dev` - 開発ビルド（watch）
- `npm run build` - 本番ビルド
- `npm run test` - Unit tests (watch mode)
- `npm run test:run` - Unit tests (single run)
- `npm run test:e2e` - E2E tests (Chrome, Playwright)
- `npm run test:safari` - Safari 拡張 E2E（macOS ローカル専用、詳細は rules/safari-messaging.md）
- `npm run typecheck` - 型チェック
- `npm run lint` - ESLint実行（手動）

## Lint

- ESLint 9.x + typescript-eslint（flat config）
- **手動実行**: `npm run lint`
- **自動実行**: Claude Code hooks (PostToolUse) で Edit/Write 後に自動実行

## Claude Code Hooks

`.claude/settings.json` に設定済み:

| Hook | トリガー | 動作 |
|------|----------|------|
| PostToolUse | Edit/Write後 | `.ts/.tsx/.js/.jsx` に ESLint --fix 自動実行 |
| PreToolUse | Edit/Write前 | `package-lock.json`, `.env`, `dist/` への書き込みブロック |

## コード規約

- TypeScript strict mode必須
- 各ファイル200行以下
- 翻訳APIは必ずservices/translator.ts経由
- Content Script内でasync/await使用時はtry-catch必須

## Linear連携

- ブランチ: `feat/PAD-{id}-{description}`
- コミット: `PAD-{id}: {message}`
- PRタイトル: `PAD-{id}: {description}`

## Chrome拡張テスト手順

1. `npm run build`
2. chrome://extensions → デベロッパーモード ON
3. 「パッケージ化されていない拡張機能を読み込む」→ dist/
4. 任意の英語ページでアイコンクリック

## Safari 拡張テスト手順

1. `npm run build:safari` — dist-safari/ を生成
2. `mv safari-extension ~/.Trash/safari-extension-$(date +%s) 2>/dev/null` → `npm run safari:convert` — 既存 `safari-extension/` を**ゴミ箱へ退避**してから Xcode プロジェクト生成（`rm` は使わない。converter は既存 dir があると失敗するため退避が必要）
3. `npm run safari:build` — .app ビルド
4. `open /Users/$(whoami)/Library/Developer/Xcode/DerivedData/SaferTranslate-*/Build/Products/Debug/SaferTranslate.app` — 拡張登録
5. Safari 設定 → 機能拡張 → SaferTranslate を ON（初回のみ）
6. 任意の英語ページでアイコンクリック

### 再ビルド後の自動リロード

Safari は `open app` だけでは新ビルドを読まない。以下で強制リロード:

```bash
pluginkit -e ignore -i com.padawansato.SaferTranslate.Extension && \
sleep 1 && \
pluginkit -e use -i com.padawansato.SaferTranslate.Extension
```

### iOS シミュレータ（PoC）

macOS 用 `safari-extension/` とは別の `safari-extension-ios/` に生成する。MyMemory での本文翻訳と動画字幕は動作確認済み、local-llm は未対応。OpenRouter は設定画面とキー未設定時のエラーまで確認済み（実キーでの翻訳は未確認）。

1. `npm run build:safari`
2. `mv safari-extension-ios ~/.Trash/safari-extension-ios-$(date +%s) 2>/dev/null` → `npm run safari:convert:ios`
3. `npm run safari:build:ios` — `safari-extension-ios/DerivedData/Build/Products/Debug-iphonesimulator/SaferTranslate.app`
4. `xcrun simctl install booted <上記 .app>` → `xcrun simctl launch booted com.padawansato.SaferTranslate`
5. シミュレータの 設定 → アプリ → Safari → 機能拡張 → SaferTranslate を ON、「すべてのウェブサイト」を「許可」（初回のみ。再インストールでは保持される）
6. `npx serve tests/fixtures -p 3333` → `xcrun simctl openurl booted "http://localhost:3333/sample-page?safertranslate_test=1"`（`sample-page.html?...` は serve の 301 でクエリが落ちるので拡張子なしで開く）
7. popup は Safari のページメニュー（アドレスバー左）→ SaferTranslate
8. 動画字幕: `xcrun simctl openurl booted "http://localhost:3333/x-video/?safertranslate_test=1"` → 動画の上に「こんにちは」が出る。翻訳エンジンは MyMemory にしておく（OpenRouter 選択中はページ起点の開始が拒否されるため、URL フラグでは始まらない）

### Safari 固有の制約

- **Service Worker で `import()` 不可** — W3C 仕様 ([w3c/ServiceWorker#1585](https://github.com/w3c/ServiceWorker/issues/1585))。local-llm は content script 内で実行
- **`content_scripts` で `"type": "module"` 非対応** — IIFE のまま利用
- **`web_accessible_resources` 必須** — content script から `import(chrome.runtime.getURL(...))` する場合、対象ファイルを宣言
- **CSP `wasm-unsafe-eval` 必須** — Transformers.js の WASM 実行に必要
- **`runtime.onMessage` と二重注入対策** — [rules/safari-messaging.md](rules/safari-messaging.md)

## ファイル構成

- src/content/ - Content Script（ページ内実行）
- src/popup/ - ポップアップUI
- src/background/ - Service Worker
- src/services/ - 共通サービス（翻訳API等）

## アーキテクチャ

### Chrome
```
[Popup] --message--> [Background SW] --message--> [Content Script]
                          |                             |
                          v                             v
                 [Offscreen Doc]                 [translator.ts]
                 Transformers.js                  /          \
                 (local-llm)              [MyMemory API]  [Background SW]
                                                            (relay for local-llm)
```

### Safari
```
[Popup] --message--> [Content Script]
                          |
                          v
                   [translator.ts]
                    /          \
            [MyMemory API]   [import(chrome.runtime.getURL('inference-engine.js'))]
                             Transformers.js 実行（Safari SW は import() 不可のため）
```

## 翻訳API

### テスト用

- MyMemory: `https://api.mymemory.translated.net/get?q={text}&langpair=en|ja`
- 無料、APIキー不要
- レート制限: 1000語/日（匿名）

### OpenRouter provider

- API キーとモデルはポップアップで設定。`chrome.storage.local` の `openrouter` キーに保存（`settings` とは別）。
- リクエストは必ず Background SW から送る（`src/background/openrouterRelay.ts`）。Content Script は `OPENROUTER_TRANSLATE` メッセージを送るだけで、キーを読まない。
- 字幕は `translateEach()` で複数行を1リクエストにまとめる。本文翻訳は未対応（1要素1リクエスト）。
- ページ起点の翻訳開始（E2E フック）は、有料 provider では `e2eAllowPaidProvider: true` を storage に入れない限り拒否する（`src/content/pageTriggerGuard.ts`）。Web ページが利用者のクレジットを使えないようにするため。
- E2E: `PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS=1 npx playwright test tests/e2e/openrouter-subtitles.test.ts`（SW の通信を Playwright が差し替えるので、実 API・実キー不要）。

### test-stub provider

- CI / 高速イテレーション用。ネットワークもモデル DL も使わない。
- 有効化: `chrome.storage.local.set({ settings: { provider: 'test-stub' } })`（popup dropdown には出していない）
- 固定辞書 (`src/services/providers/test-stub.ts`) にない入力は `[stub] <text>` を返すので、「stub が走ったか他 provider が silent に通ったか」がテストで区別できる。

## Git運用

- MVP期: main直接開発
- タグ: セマンティックバージョニング (v0.1.0, v0.2.0...)
- MVP完了後: git worktree運用へ移行

## Voice Notification

常にタスクの進捗状況の報告を

- 内容: 基本はタスクの進捗状況の報告。それ以外は技術的な解説をする。
- When: 1つのIssue50%・100%完了時、問題発生時、計画変更時、質問時
- ツール: `mcp__voicevox__speak` または `say` コマンド
- voicevox設定: `speaker=3, speedScale=1.5`
- claude設定: subagent/backgroundで実行
