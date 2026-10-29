# 実装計画: Illustrator（.ai）・Photoshop（.psd / .psb）対応の拡充

作成: 2026-10-29 15:00 JST ／ 対象: なんでもローカルビューア（https://view.a-ef.com、リポ https://github.com/grok-prtex/local-viewer、作業コピー `/workspace/local-viewer/app`）
承認: ユーザー判断（2026-10-29）「.ai と .psd/.psb、レイヤーパネル込みで進める。切替後は『近似表示』と明示。初期表示は埋め込み統合画像」

## 0. 前提（現状のコード・必読）
- 形式一覧: `app/src/detect.ts` の `FORMATS`（`ready: true` だけ載る。準備中は存在しない方針）。判定は `detectFormat(name, head)`（先頭バイト→拡張子の順）。
- ビューアは `app/src/App.tsx` で `lazy(() => import('./viewers/XxxViewer'))`、`switch (kind)` で振り分け（例: `case 'pdf': return <PdfViewer file={file} />;` 200 行付近）。
- PDF: `pdfjs-dist ^6.4.299`、`app/src/viewers/PdfViewer.tsx`。
- **PSD は既に部分対応済み**: `FORMATS` に `{ kind:'image', label:'Photoshop', exts:['psd'] }`、`src/media.ts` で `8BPS` → `imageSub = 'psd'`、`src/viewers/ImageViewer.tsx` 57 行付近で `await import('ag-psd')` → `readPsd(buf, { skipLayerImageData:true, skipThumbnail:true, useImageData:true })` → 統合画像を表示、注記「合成済みの画像を表示しています（レイヤーごとの表示はしていません）。」。`ag-psd ^31.0.3` は依存に入っている（最新 34.1.0、MIT、https://github.com/Agamnentzar/ag-psd）。
- 文言は日本語が原文、英訳は `app/src/en.ts`（キー＝日本語原文）。`t('…')` で引く。`src/i18n.test.ts` が訳漏れを検査する想定（実装前に中身確認）。
- テスト: vitest（`src/*.test.ts`、フィクスチャ `app/tests/fixtures/`、出典は `tests/fixtures/SOURCES.txt`）、E2E は `app/e2e/*.spec.ts`（Playwright、`e2e/private/**` は PW_PRIVATE=1 のときだけ）。受け入れは `app/e2e/private/a1-runner.mjs`（1 ケース 1 Chrome、pageerror・外部通信で不合格）、サンプルは `acceptance/files/`（公開リポに入れない）、出典 `acceptance/urls.tsv`、表生成 `acceptance/scripts/make_acceptance_md.py` → `ACCEPTANCE.md`。
- **注意（過去事故）**: `npx playwright test` を引数なしで実行しない（ACCEPTANCE.md 上書き事故 2026-10-23）。
- デプロイ: `cd app && npm test && npm run build && npx wrangler@3 pages deploy dist --project-name local-viewer --branch main`、その後 `npm run verify-live`（README 119 行）。GitHub へ push（CI `app/ci/` は build-and-hash のみ）。

## 1. ゴールと範囲
### 範囲
1. `.ai`（PDF 互換で保存されたもの）を既存 PdfViewer で表示。
2. `.psd` に加えて `.psb` を表示（統合画像が初期表示）。
3. PSD/PSB にレイヤーパネル（ツリー・グループ・表示チェック・「元に戻す」・「近似表示」バッジ）。
### 範囲外
- PDF 互換オフの .ai（PostScript のみ）、EPS、InDesign、XD、Premiere 等 → 一覧に載せない／案内して表示しない。
- 統合画像のない PSD（「互換性を優先」オフ）→ 表示しない（レイヤー合成で代用しない。近似を初期表示にしないため）。
- 編集・書き出し・テキストレイヤーの再描画・調整レイヤー/レイヤー効果の再現・カラープロファイル変換。
### ユーザー方針（厳守）
- ほぼ完璧に出せるものだけ一覧に載せる。「準備中」表記は作らない。
- 完全ローカル: ファイルはブラウザ内だけで解析。アップロード・外部通信ゼロ（受け入れランナーが外部通信で不合格にする）。ag-psd / pdf.js は同梱、CDN 読み込み禁止。

## 2. 変更・追加ファイル
| パス | 内容 |
|---|---|
| `app/src/detect.ts` | `FormatKind` に `'ai'` と `'psd'` を追加。`FORMATS` に `{ kind:'ai', label:'Illustrator（PDF 互換）', group:'Image', exts:['ai'], ready:true }`、Photoshop 行を `{ kind:'psd', label:'Photoshop（PSD / PSB）', group:'Image', exts:['psd','psb'], ready:true }` に置換。判定追加（§3）。 |
| `app/src/adobe.ts`（新規） | 純関数: `aiKind(head: Uint8Array): 'pdf' \| 'ps' \| 'unknown'`、`psdVersion(head): 1 \| 2 \| null`、`PSD_MAX_BYTES`、レイヤーツリー変換 `toLayerTree(psd)`。 |
| `app/src/adobe.test.ts`（新規） | §7 のユニットテスト。 |
| `app/src/media.ts` | `imageSub` の `8BPS` 判定は残してよいが、`detect.ts` で `psd` を `image` より先に返すようにする（ImageViewer に流れないように）。`ext === 'psd'` の行は削除または `psb` も同様に。 |
| `app/src/viewers/ImageViewer.tsx` | `case 'psd'` を削除（PsdViewer に移管）。共通の拡大縮小 UI を流用したい場合は表示部分をコンポーネントとして export。 |
| `app/src/viewers/PsdViewer.tsx`（新規） | 統合画像表示＋レイヤーパネル（§5）。 |
| `app/src/viewers/psdWorker.ts`（新規・推奨） | ag-psd を Web Worker 内で実行（大きなファイルで UI を止めない）。Vite の `new Worker(new URL('./psdWorker.ts', import.meta.url), { type:'module' })`。 |
| `app/src/App.tsx` | `const PsdViewer = lazy(() => import('./viewers/PsdViewer'));`、`case 'ai': return <PdfViewer file={file} />;`（または `<PdfViewer file={file} source="ai" />` で注記を出す）、`case 'psd': return <PsdViewer file={file} />;`。 |
| `app/src/viewers/PdfViewer.tsx` | 任意 prop `note?: string` を受け、上部に注記表示（.ai のとき §4 の注記）。 |
| `app/src/en.ts` | §6 の訳を追加。 |
| `app/src/app.css` | レイヤーパネルのスタイル（既存トークン `tokens.css` の変数のみ使用、色直書き禁止）。 |
| `app/e2e/newfmt.spec.ts` または新規 `app/e2e/adobe.spec.ts` | E2E（§7）。 |
| `app/tests/fixtures/adobe/`（新規）＋ `SOURCES.txt` | 小さな公開サンプル（ライセンス確認済みのものだけ）。 |
| `acceptance/urls.tsv`・`acceptance/files/`・`a1-runner.mjs` のケース定義 | 受け入れ行追加（§7）。 |
| `ACCEPTANCE.md`・`BACKLOG.md` | §8。 |
| `app/scripts/gen-licenses.mjs` 出力 / `NOTICE` | ag-psd 版上げ時にライセンス一覧が更新されることを確認。 |

## 3. 判定ロジック（`detect.ts` / `adobe.ts`）
`detectFormat` で `%PDF` 判定（現 109 行）より**前**に置く:
```ts
if (ext === 'ai') {
  const k = aiKind(head);           // head は先頭 1024 バイト以上を渡す（足りなければ呼び出し側で読み足す）
  if (k === 'pdf') return 'ai';
  return 'unknown';                  // App 側で ai 専用の拒否メッセージを出すため、別途 rejectReason を返す（下記）
}
if (ascii(head,0,4) === '8BPS') { const v = psdVersion(head); if (v === 1 || v === 2) return 'psd'; }
```
- `aiKind`: 先頭 1024 バイト内に `%PDF-` があれば `'pdf'`（Illustrator は先頭にバイナリヘッダがある場合があるため 0 バイト目固定にしない）。`%!PS-Adobe` で始まる（または先頭 1024 内にあり `%PDF-` が無い）→ `'ps'`。それ以外 `'unknown'`。
- `psdVersion`: `8BPS` の直後 2 バイト（big-endian）が 1 → PSD、2 → PSB。その他は null（不正ファイル扱い）。拡張子と食い違っても中身優先（`.psd` 名の PSB も可）。
- 拒否理由の伝え方: 既存に「未対応」表示経路があるので、`detect.ts` に `export function rejectNote(name, head): string | null` を追加し、App の unknown 表示で note を出す（ai の `ps`/`unknown` と、`8BPS` だが版不正の場合）。既存の unknown UI を確認し、最小変更で文言を差し込む。
- 先頭読み込み量: App が `detectFormat` に渡す head の長さを確認し、1024 未満なら 1024 に増やす（他判定への影響なし）。

## 4. Illustrator（.ai）
- 表示: 既存 PdfViewer にそのまま `File` を渡す（pdf.js は先頭のゴミバイトを許容し `%PDF-` を探す）。Worker・CMap 等の設定は既存のまま。
- 複数アートボード: pdf.js が返すページをすべて表示（Illustrator は「各アートボードを PDF ページとして保存」設定のときのみ複数ページ。既定では 1 ページ目に最初のアートボードのみのことがある）。注記で限界を明示:
  - 注記「Illustrator ファイルに保存された PDF 互換データを表示しています。保存時の設定によっては、最初のアートボードだけが表示されます。」
- 拒否（PDF 互換オフ・PostScript のみ）: 「この Illustrator ファイルには表示用の PDF 互換データが含まれていません。Illustrator で「PDF 互換ファイルを作成」をオンにして保存し直すと表示できます。」
- pdf.js が読み込み失敗した .ai は既存 PDF のエラー表示に任せる（追加対応なし）。

## 5. Photoshop（.psd / .psb）— `PsdViewer.tsx`
### 5.1 読み込み
- サイズ上限 `PSD_MAX_BYTES = 500 * 1024 * 1024`（500 MB）。理由: 統合画像は RGBA8 で幅×高×4 バイト、ag-psd は ArrayBuffer 全体＋デコード結果を同時に保持するため実メモリはファイルの 2〜4 倍。モバイル Safari/Chrome のタブ上限（約 1〜2 GB）と 32bit 配列長制限を考えると 500 MB が実用上限。超過時は読まずに拒否。加えて **ピクセル上限** `PSD_MAX_PIXELS = 268_435_456`（16384×16384）を `ag-psd` のヘッダ読み後に確認し、超過なら拒否（Canvas 上限）。
  - 上限超過文言「このファイルは大きすぎるため表示できません（上限 500 MB・約 2 億 6 千万ピクセル）。」
- 初回描画: Worker 内で `readPsd(buf, { skipLayerImageData: true, skipThumbnail: true, useImageData: true })`。返すのは `imageData`（transfer）と、レイヤーのメタ情報（name / hidden / opacity / blendMode / children / left/top/right/bottom / 種別: group・text・adjustment・smart object の判定）だけ。`buf` は Worker へ transfer してメイン側で保持しない。
- 統合画像なし（`!psd.imageData`）→ 拒否:「この Photoshop ファイルには統合画像が保存されていないため表示できません。Photoshop で「互換性を優先」をオンにして保存し直すと表示できます。」
  - 注意: ag-psd は統合画像が無いと全面透明/白の imageData を返す版がある。実装者は「互換性を優先」オフの実ファイルで挙動を確認し、判定条件（例: 画像リソース 1057 の `hasRealMergedData`/`versionInfo.hasRealMergedData === false`）を採用すること。ag-psd の `psd.imageResources.versionInfo` を参照。
- 16bit / 32bit / CMYK / グレースケール / インデックス: `useImageData:true` で ag-psd が 8bit RGBA に変換する。現行コードの `Uint8ClampedArray|Uint8Array` 以外は拒否するチェックは維持しつつ、16bit（Uint16Array）・32bit（Float32Array）は自前で 8bit に変換（16bit: `>>8`、32bit: 0–1 を clamp×255、ガンマはそのまま）して表示する。CMYK は ag-psd の簡易変換（ICC 非適用）。
  - 注記（該当時のみ）「CMYK／16 ビット以上の画像を、画面表示用に 8 ビット RGB へ変換して表示しています（カラープロファイルは適用していないため、色が Photoshop と少し異なる場合があります）。」
  - ※ ユーザー方針「ほぼ完璧」との関係: CMYK の色差は小さいが残る。**未決事項 Q1** 参照。
- 版上げ: `ag-psd` を ^31 → ^34 系へ上げる（PSB・新しいリソースへの追随）。上げた後に既存 psd 受け入れ行が通ることを確認。破壊的変更は CHANGELOG（https://github.com/Agamnentzar/ag-psd/blob/master/CHANGELOG.md）で確認。

### 5.2 レイヤー画像（遅延デコード）
- パネルで最初にチェックを変えたときにだけ、Worker で 2 回目の `readPsd(buf, { skipCompositeImageData: true, skipThumbnail: true, useImageData: true })` を実行してレイヤー画像を取得（buf は Worker 側で保持）。進行中は既存 `progress.tsx` の表示。
- 合成は Worker 内 OffscreenCanvas（無ければメイン Canvas）で、表示中レイヤーを下から順に `globalAlpha = opacity`、`globalCompositeOperation` は normal/multiply/screen/overlay/darken/lighten/color-dodge/color-burn/hard-light/soft-light/difference/exclusion/hue/saturation/color/luminosity を対応付け、その他（linear burn 等）は normal。マスク・クリッピング・レイヤー効果・調整レイヤー・テキストの再描画はしない（ag-psd のラスタ画像があればそれを使う）。
- このため切替後は必ず「近似表示」バッジを出す。
- メモリ: レイヤー画像デコード前に `幅×高×4×レイヤー数` を概算し 1.5 GB を超える場合は「レイヤーが多すぎるため、レイヤーごとの表示はできません（統合画像は表示しています）。」としてパネルのチェックを無効化（ツリー閲覧は可）。

### 5.3 レイヤーパネル UI
- 配置: PC 幅（≥ 900px）は画像の右側に幅 280px の固定パネル（折りたたみ可）、狭い幅は画像の下に「レイヤー（N）」の開閉式。既存の ModelTree.tsx（CAD の部品ツリー）の見た目・操作に揃える（**流用推奨**）。
- ツリー: Photoshop と同じく上が前面。グループは ▸/▾ で開閉（初期は全展開、50 件超は第 1 階層のみ展開）。各行: チェックボックス（表示）、種別アイコン（グループ／テキスト「T」／調整「◐」／スマートオブジェクト）、名前（省略＋title）。元ファイルで非表示のレイヤーは初期チェックなし。
- 親グループのチェックを外すと子は灰色表示（子のチェック状態は保持）。
- 「元に戻す」ボタン: 全チェックを読み込み時の状態に戻し、**統合画像の表示に戻す**（バッジ消える）。
- 「近似表示」バッジ: チェック状態が元と違う間だけ、画像左上に表示。バッジ横（またはホバー/タップ）で説明。
- キーボード: Tab で行移動、Space で表示切替、←→ で開閉。アクセシビリティ: `role="tree"`/`treeitem`、`aria-checked`。
- スタイル: a-ef Design System（`tokens.css` の変数、IBM Plex Sans JP、既存ボタン/チェックの class）。ライト/ダーク両対応、色の直書き禁止。
- 画像側の拡大縮小・パン: ImageViewer の既存 UI と同じ操作（ズーム表示「NN%」・サイズ「W × H px」表示）。

## 6. 文言（日本語原文そのまま／英訳は en.ts に追加）
| 日本語（キー） | English |
|---|---|
| Illustrator（PDF 互換） | Illustrator (PDF-compatible) |
| Photoshop（PSD / PSB） | Photoshop (PSD / PSB) |
| Illustrator ファイルに保存された PDF 互換データを表示しています。保存時の設定によっては、最初のアートボードだけが表示されます。 | Showing the PDF-compatible data saved in this Illustrator file. Depending on the save settings, only the first artboard may be shown. |
| この Illustrator ファイルには表示用の PDF 互換データが含まれていません。Illustrator で「PDF 互換ファイルを作成」をオンにして保存し直すと表示できます。 | This Illustrator file has no PDF-compatible data to display. Re-save it in Illustrator with “Create PDF Compatible File” turned on. |
| この Photoshop ファイルには統合画像が保存されていないため表示できません。Photoshop で「互換性を優先」をオンにして保存し直すと表示できます。 | This Photoshop file has no saved composite image, so it can’t be displayed. Re-save it in Photoshop with “Maximize Compatibility” turned on. |
| このファイルは大きすぎるため表示できません（上限 500 MB・約 2 億 6 千万ピクセル）。 | This file is too large to display (limit: 500 MB, about 268 million pixels). |
| CMYK／16 ビット以上の画像を、画面表示用に 8 ビット RGB へ変換して表示しています（カラープロファイルは適用していないため、色が Photoshop と少し異なる場合があります）。 | This CMYK / 16-bit or higher image is converted to 8-bit RGB for display (no color profile is applied, so colors may differ slightly from Photoshop). |
| レイヤー（{0}） | Layers ({0}) |
| 元に戻す | Reset to original |
| 近似表示 | Approximate view |
| レイヤーの表示を切り替えた画像は、このビューアで重ね直した近似表示です。レイヤー効果・調整レイヤー・マスクなどは反映されません。元の見た目は「元に戻す」で表示できます。 | After toggling layers, the image is re-composited by this viewer and is approximate. Layer effects, adjustment layers, masks, etc. are not applied. Press “Reset to original” to see the original. |
| レイヤーを読み込んでいます… | Loading layers… |
| レイヤーが多すぎるため、レイヤーごとの表示はできません（統合画像は表示しています）。 | Too many layers to toggle individually (the composite image is shown). |
| グループ | Group |
| テキスト | Text |
| 調整レイヤー | Adjustment layer |
| スマートオブジェクト | Smart object |
- 既存注記「合成済みの画像を表示しています（レイヤーごとの表示はしていません）。」は削除（en.ts の対応行も削除）。

## 7. テスト
### ユニット（vitest、`src/adobe.test.ts`・`src/detect.test.ts`）
- `aiKind`: 先頭 `%PDF-1.6` → pdf／先頭に 30 バイトのバイナリ後 `%PDF-` → pdf／`%!PS-Adobe-3.0` → ps／`%PDF-` が 1100 バイト目 → unknown。
- `psdVersion`: `8BPS 00 01` → 1、`8BPS 00 02` → 2、`8BPS 00 03` → null。
- `detectFormat`: `a.ai`(PDF 互換) → 'ai'、`a.ai`(PS) → 'unknown'＋`rejectNote` が ai 文言、`x.psd`/`x.psb`/拡張子違いの 8BPS → 'psd'、`.pdf` 既存ケースが壊れないこと。
- `toLayerTree`: グループ入れ子・hidden の反映（ag-psd の `Psd` 型のモックで）。
- 16bit→8bit 変換関数。
- i18n: 新文言すべてに英訳があること（既存 i18n.test.ts に乗る）。
### E2E（`app/e2e/adobe.spec.ts`、公開フィクスチャのみ）
- .ai（PDF 互換）でページ canvas が描画され注記が出る／PS 版 .ai で拒否文言。
- .psd で統合画像・「レイヤー（N）」表示→1 つ外すと「近似表示」バッジ→「元に戻す」でバッジ消滅。.psb で表示。
- 外部通信 0 件（`page.on('request')` でオリジン外を検出）。
### 受け入れ用実ファイル（`acceptance/files/`、出典を `acceptance/urls.tsv` に）
- 既存: `psd__src.psd` https://raw.githubusercontent.com/Agamnentzar/ag-psd/master/test/layer-mask/src.psd （MIT）
- ag-psd テスト群から追加（MIT、実装者が実在確認して選ぶ）: https://github.com/Agamnentzar/ag-psd/tree/master/test/read と test/read-write — グループ入り、16bit、CMYK、テキストレイヤー、調整レイヤー、PSB（存在すれば）の各 1 本。PSB が無い場合は Photoshop でユーザーに作ってもらう（Q3）。
- psd-tools のテスト資料（MIT）: https://github.com/psd-tools/psd-tools/tree/main/tests/psd_files — 16/32bit・CMYK・グレースケール・`.psb` が揃っている（実在確認の上で使用）。
- .ai（PDF 互換）: 公開のライセンス明確なもの（例: Wikimedia Commons の `.ai` は少ないため、Inkscape で作れない点に注意）。見つからない場合は Q2 のとおりユーザー提供。
- ユーザー提供（必須）: ①「PDF 互換ファイルを作成」オフの .ai、②「互換性を優先」オフの .psd。加えて推奨: ③複数アートボードの .ai（「各アートボード」保存あり/なし）、④大きめの .psb。`private-samples/` に置き公開リポに入れない。
- 期待値: 表示ケースは「W × H px」または「N ページ」、拒否ケースは §6 の文言。全件 pageerror 0・外部通信 0。

## 8. ドキュメント更新
- `BACKLOG.md`: P1 に行追加（ID 例 AD1「.ai / .psd・.psb（レイヤーパネル）」、状態→完了時に変更記録へ要約・commit・deploy ID・verify-live 結果）。
- `ACCEPTANCE.md`: `make_acceptance_md.py` で新節「Illustrator / Photoshop」を生成（手編集しない）。ファイル表に ai / psb 行、機能表に「PSD レイヤーパネル（切替・近似表示・元に戻す）」行。
- `SPEC.md` の対応形式に .ai / .psb を追記、範囲外（PS 版 .ai・統合画像なし PSD）を明記。

## 9. 手順と工数（目安）
| # | 手順 | 工数 |
|---|---|---|
| 1 | ag-psd 版上げ・既存 PSD 表示の確認 | 0.25 日 |
| 2 | 判定（adobe.ts・detect.ts）＋ユニットテスト | 0.25 日 |
| 3 | .ai を PdfViewer へ（注記・拒否文言） | 0.25 日 |
| 4 | PsdViewer（Worker・上限・統合画像なし拒否・深度変換） | 0.75 日 |
| 5 | レイヤーパネル UI＋遅延デコード＋合成＋近似表示 | 1.0 日 |
| 6 | 文言・英訳・CSS・ダーク確認 | 0.25 日 |
| 7 | E2E＋受け入れサンプル収集・ランナー追加 | 0.5 日 |
| 8 | build・deploy・verify-live・本番受け入れ・ドキュメント | 0.25 日 |
| | 合計 | 約 3.5 日 |

## 10. デプロイ手順（現行どおり）
```
cd /workspace/local-viewer/app
npm test
npx playwright test e2e/adobe.spec.ts   # 引数なし実行は禁止
npm run build
npx wrangler@3 pages deploy dist --project-name local-viewer --branch main
npm run verify-live
PW_PRIVATE=1 node e2e/private/a1-runner.mjs   # 本番受け入れ（対象ケースだけで可、全件なら既存手順）
git push   # grok-prtex/local-viewer main
```
- ユーザー方針「常に本番に出す」に従い、受け入れ合格後に本番反映。コスト方針: 実装エージェントは最安設定、重いビルドは必要回数だけ。

## 11. リスクと代替策
| リスク | 代替策 |
|---|---|
| 統合画像なし判定が ag-psd の版で不安定 | versionInfo.hasRealMergedData を優先、無ければ「全画素透明かつレイヤーあり」で判定。実ファイル②で確認 |
| 大きい PSB でタブが落ちる | 500 MB／ピクセル上限、Worker 化、buf をメインに残さない。落ちる実例が出たら上限を下げる |
| ag-psd のバンドル増 | 既に動的 import 済み。Worker 経由でも PSD を開くときだけ読み込まれることを build 出力で確認 |
| .ai の 2 枚目以降のアートボードが出ない | 注記で明示（仕様上の限界）。範囲外 |
| CMYK の色差 | 注記で明示。ユーザーが不可とした場合は CMYK を拒否に切替（Q1） |
| 近似表示が元と大きく違う（効果多用） | 初期は必ず統合画像、切替時は常にバッジ＋説明。「元に戻す」で即復帰 |
| ag-psd v31→v34 の破壊的変更 | CHANGELOG 確認、既存受け入れ psd 行で回帰確認 |

## 12. 完了条件（DoD）
- [ ] `.ai`（PDF 互換）が表示され、注記が出る。PS 版 .ai は拒否文言。
- [ ] `.psd` / `.psb` の統合画像が初期表示。統合画像なしは拒否文言。上限超過は拒否文言。
- [ ] レイヤーパネル: ツリー・グループ開閉・表示切替・「近似表示」バッジ・「元に戻す」が動く。ライト/ダーク、PC/スマホ幅で崩れない。
- [ ] 対応形式一覧に「Illustrator（PDF 互換）」「Photoshop（PSD / PSB）」が載る。「準備中」表記なし。
- [ ] 英語切替で全文言が英訳される。
- [ ] `npm test` 全合格、E2E 合格、外部通信 0。
- [ ] 本番 deploy・verify-live 一致・本番受け入れ（公開サンプル＋ユーザー提供 2 本）合格、ACCEPTANCE.md・BACKLOG.md・SPEC.md 更新、push 済み。

## 13. 未決事項（ユーザー確認）
- Q1: CMYK／16bit を「8bit RGB 変換＋注記」で表示してよいか（ほぼ完璧の基準内か）。不可なら CMYK は拒否。
- Q2: 受け入れ用の実ファイル提供: PDF 互換オフ .ai、互換性を優先オフ .psd（必須）、複数アートボード .ai・大きめ .psb（推奨）。
- Q3: サイズ上限 500 MB で良いか。
