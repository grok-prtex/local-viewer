# なんでもローカルビューア（view.a-ef.com）

業務で受け取ったファイルを、**ソフトのインストールなし・サーバーへのアップロードなし**で、ブラウザだけで表示するツールです。「このファイル、開けない」と思ったときに、とりあえずドラッグ＆ドロップする場所を目指しています。

- 公開先: https://view.a-ef.com
- ライセンス: MIT（同梱ライブラリはそれぞれのライセンス。`LICENSE` / `NOTICE` / `tests/fixtures/SOURCES.txt` を参照）
- 画面下の「ソースコード（GitHub）」の横に、公開中のビルドのコミットを表示しています。
- **社内サーバーにそのまま置けます。** このリポジトリからビルドしたものは、外部と一切通信しません（解析ツール・CDN・外部フォントなし、測定 ID などの設定もなし）。手順は「[社内サーバーに置く](#社内サーバーに置く)」を見てください。

## テキスト・ソースコード

TXT / LOG / INI などは文字コードを自動判定します（UTF-8 / UTF-16 / Shift_JIS / EUC-JP）。Markdown は DOMPurify で無害化して表示し、外部の画像は読み込みません。JSON / XML は整形表示、ソースコード（Python / JS / TS / C / C# / Java / Go / Rust / VBA / ST・SCL / G コードなど）は同梱の highlight.js でハイライトします。行番号・折り返し・Ctrl+F 検索に対応しています。HTML は `sandbox` 付きの iframe（スクリプト無効、`default-src 'none'`）の中で表示します。ZIP はフォルダーツリーで中身を見られます。

## 表形式のデータ（CSV / TSV / SQLite / Parquet / Access / SQL ダンプ）

どの形式も同じ表示部品（`src/viewers/DataGrid.tsx`）で開きます。
- 表示している行だけを描画するので、数万行でも軽く動きます（上限 40 万行。それより多いときは先頭を表示して案内します）。見出し行と行番号の列はスクロールしても固定です。
- セル選択：クリックで 1 セル、ドラッグ・Shift+クリックで範囲、行番号・列見出しで行・列全体、矢印キー（Shift で範囲、Ctrl で端、PageUp/Down、Home/End）、Ctrl+A で全体。Ctrl（⌘）+C か「コピー」ボタンでタブ区切り（TSV）にコピーします（Excel に貼り付けられます。タブ・改行・引用符を含む値は Excel と同じく引用符で囲みます）。
- 長い値は表の中では「…」で省略し、選択したセルの全文を表の下に省略なしで表示します。
- SQLite は整数を BigInt のまま取り出すため、2^53 を超える値（9007199254740993 など）も丸めずに表示・コピーできます。結果が 0 件のときも列名と「0 件です」を表示します。
- 並べ替え・絞り込み・検索：列見出しの ▼（Excel 風）から、昇順／降順の並べ替え、値一覧のチェック（件数つき、「(すべて選択)」「(空白セル)」、一覧内検索）、数値フィルター（等しい／より大きい／以上／より小さい／以下／範囲）、テキストフィルター（含む／含まない／で始まる／で終わる／等しい）が使えます。フィルター中の列は漏斗アイコンになります。数値の列は数値順（2^53 を超える整数も BigInt で正確に比較）、空欄・NULL は向きに関わらず最後。複数列は AND。ツールバーの検索で表全体のキーワード（一致セルを強調、前へ／次へ、Ctrl+F）。元の行番号は並べ替えても変わりません。
- SQLite のテーブル（500 行ずつのページ分け）は、並べ替え・絞り込み・検索を **SQL（ORDER BY / WHERE / COUNT）で表全体に対して**行います（ページの中だけを並べ替えて誤解を生まないため）。同じ値の行は rowid 順でページをまたいでも重複・欠落しません。Parquet はページ単位の読み込みのため、画面にその旨を表示します。CSV / TSV は読み込んだ全行が対象です。
- SQLite の文字の並べ替えは SQLite 標準（文字コード順）、メモリ上の表（CSV など）は自然順（`2` < `10`）です。

### SQL ファイル（.sql）

- 開くと「ソース」（SQL の色付き。先頭 1 MB）と「テーブル」の 2 つのタブ。ファイルは**実行せず**、ブラウザの中の SQLite（sql.js）に取り込んでテーブルとして表示します（外部通信なし）。
- 取り込みは Web Worker の中で、ファイルを 8 MB ずつ読んで文に分け、1 つのトランザクションで入れます（62 MB・60 万行で約 3 秒、画面は止まりません）。メモリ保護のため、データベースが約 512 MB に達したらそこで止めて案内します。
- 文の切り分け（`public/sql-dump.js`）：引用符・コメント・`$$` 引用・MySQL の `\` エスケープ・`DELIMITER`・PostgreSQL の `COPY … FROM stdin`・SQLite のトリガー本文の `;` を扱います。MySQL の `/*!… */` は中身を読みます。
- 方言の読み替えは最小限の薄いものだけです（SQL の変換器は作っていません）：`public.` などスキーマ名の除去、`INSERT IGNORE`、`0x…`、`_utf8'…'`、`CREATE OR REPLACE VIEW`、`DROP TABLE a, b`。`CREATE TABLE` が SQLite で通らないときは、本文から列名・大まかな型（整数／数値／文字／バイナリ）・PRIMARY KEY だけを取り出して作ります（制約・既定値・索引は含まれません。画面にその件数を表示）。
- 読めなかった文は「何が・何件・なぜ」を種類ごとに表示します（ビュー・トリガー・関数・プロシージャ・型は SQLite にないため読み込みません。表の中身に影響する失敗と、影響しない制約・索引は分けて表示）。SET・権限・SELECT などは実行せず件数だけ示します。
- 文字コードは UTF-8 / Shift_JIS / EUC-JP / UTF-16 を先頭から自動判別します。
- 公開サンプルでの確認（行数は元ファイルの INSERT / COPY の行数と一致）：Chinook（SQLite）15,607 行、Sakila（MySQL）46,273 行、Pagila（PostgreSQL・COPY）122,209 行。

## 対応形式

| 分類 | 形式 | 状態 | 使用ライブラリ |
|---|---|---|---|
| Office | PDF | 対応 | PDF.js（pdfjs-dist） |
| 表 | CSV | 対応（値のみ。UTF-8 / Shift_JIS を自動判別） | SheetJS（xlsx） |
| 表 | SQL（.sql ダンプ） | 対応（ソースの色付き表示＋ブラウザ内の SQLite に取り込んでテーブル表示。MySQL / PostgreSQL の方言は読める範囲を表示し、読めなかった文は理由つきで案内） | sql.js（SQLite の WebAssembly 版）＋ 自前の文の切り分け（`public/sql-dump.js`） |
| Mail | EML | 対応（ヘッダー・本文・添付の保存と表示） | postal-mime |
| Mail | MSG | 対応 | @kenjiuno/msgreader |
| CAD | DXF | 対応（線・円・円弧・ポリライン・楕円・ブロック、画層の表示切替。文字・寸法は未表示） | dxf-parser ＋ Three.js（自前描画） |
| CAD | STEP / STP / IGES / IGS | 対応 | occt-import-js（OpenCascade の WebAssembly 版、Web Worker 内で実行）＋ Three.js |
| CAD | STL | 対応 | Three.js STLLoader |
| CAD | 3D PDF（U3D） | 対応（PDF 内の U3D を自前デコーダーで表示、ページ表示と切替） | 自前（Intel U3D Sample Software, Apache-2.0 を参考に移植。NOTICE 参照） |
| CAD | 3D PDF（PRC） | 検出のみ（「この3DPDF（PRC形式）はまだ未対応です」と表示、ページは表示） | — |
| CAD | U3D | 対応（ベースメッシュのみ。プログレッシブ部分は未対応） | 同上 |
| Image | PNG / JPEG / GIF / WebP / AVIF / BMP / ICO / SVG | 対応（ブラウザ標準。SVG は img 要素で表示しスクリプト無効） | — |
| Image | HEIC / HEIF | 対応 | libheif-js（LGPL-3.0、未改変の WASM を /vendor/libheif から別ファイルとして配信） |
| Image | TIFF（複数ページ）/ PSD（合成画像）/ TGA / JPEG XL | 対応 | UTIF.js（MIT）/ ag-psd（MIT）/ Three.js TGALoader / @jsquash/jxl（Apache-2.0） |
| Image | カメラ RAW | 埋め込みプレビュー JPEG を表示（現像はしない） | 自前 |
| Media | MP4 / MOV / WebM / MKV / MP3 / WAV / M4A / OGG / FLAC | ブラウザが再生できる範囲で対応（blob URL） | — |
| Archive | ZIP | 対応（一覧、保存、中の対応ファイルをそのまま表示） | JSZip |
| Archive | 7z / TAR / GZ / TGZ | 対応（ZIP と同じ一覧・保存・表示。.gz は中のファイルを開く。暗号化・壊れたファイルは案内。7z は 512MB、gz は展開後 1GB まで） | libarchive.js（WASM、/vendor/libarchive から配信）/ ブラウザ標準の DecompressionStream / 自前の tar 読み取り |
| Office | TSV | 対応（列幅を変更可、セル選択・コピー、UTF-8 / UTF-16 / Shift_JIS） | 自前 |
| Office | Parquet | 対応（列の型・行数・ページ送り・列幅） | hyparquet ＋ hyparquet-compressors |
| Mail | MBOX | 対応（日付・差出人・件名の一覧、件名で EML 表示。ISO-2022-JP / Shift_JIS / UTF-8） | 自前 ＋ postal-mime |
| CAD | OBJ（+MTL）/ 3MF / glTF / GLB / PLY | 対応（同時に選んだ MTL・テクスチャ・.bin を使う。Draco 圧縮の glTF も可） | Three.js（OBJLoader / MTLLoader / 3MFLoader / GLTFLoader / DRACOLoader / PLYLoader） |
| Font | TTF / OTF / WOFF / WOFF2 | 対応（情報、日本語・英語の見本、文字の入力、グリフ一覧、可変フォントの軸） | fontkit |
| BIM | IFC / IFCZIP（IFC2x3・IFC4・IFC4.3） | 対応（色・透明度、空間構造（敷地・建物・階）と IFC クラス別の件数、属性（Pset・数量・タイプ・分類・材料・GlobalId）、非表示・これだけ表示、階の切替、断面、2 点間の距離。IfcSpace は最初は非表示。形状の計算は Web Worker 内。スマホでは 80MB を超えると確認してから開く。上限 1.5GB） | web-ifc（MPL-2.0、未改変の WASM を /vendor/web-ifc から配信）＋ Three.js（BatchedMesh） |
| BIM | RVT / RFA / RTE / RFT（Revit）・PLN / PLA / GSM / TPL（Archicad） | 開けない形式として「IFC で書き出してください」と書き出し方を案内 | — |

Word・Excel・PowerPoint・DWG は表示品質が基準に届かないため非対応です（詳細は OFFICE.md）。AVI・WMV・FLV もブラウザで再生できず、同梱できる変換手段（ffmpeg.wasm は約 30 MB・GPL/LGPL の構成・低速）がないため非対応です。いずれも開くと未対応ファイルとして案内します。「準備中」の形式はありません。

3D ビューアは、回転・移動・拡大縮小・全体表示・ワイヤーフレーム切替・背景の白黒切替と、外形寸法（バウンディングボックス）の表示ができます。


## プライバシーの設計（レビューする方へ）

### 基本方針
1. ファイルは `File` API でブラウザ内に読み込み、JavaScript / WebAssembly でその場で解析します。**ファイルの中身・名前をサーバーへ送る処理はありません**（アップロード用の API もサーバー側の処理もありません。サイトは静的ファイルだけです）。
2. 解析ライブラリ、WASM、PDF の CMap・標準フォント、IBM Plex のフォントは、すべてこのサイト自身から配信します。CDN・解析ツール・広告は使いません。
3. 上の 1・2 が守られていることを、ブラウザの CSP（Content-Security-Policy）で**強制**しています。コードに不具合があっても、外部オリジンへの通信はブラウザが止めます。ビルドした HTML には同じ CSP を `<meta>` でも埋め込んでいるため、ヘッダーを設定できないサーバーに置いても効きます（`frame-ancestors` だけは `<meta>` では効かないため、ヘッダーで指定します）。
4. このリポジトリには利用統計の仕組みはありません。公開サイト view.a-ef.com だけは、デプロイ時に `site.js` を差し替えて匿名の利用統計を取っています（「[設置先ごとの追加スクリプト（site.js）](#設置先ごとの追加スクリプトsitejs)」）。

### CSP の全文（`public/_headers`）
すべてのパス:
```
default-src 'none'; media-src 'self' blob:; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self' blob: data:; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; frame-src 'self' blob: data:; child-src 'self' blob: data:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; manifest-src 'self'
```
`/occt-worker.js`（STEP / IGES を読む Web Worker）だけ:
```
default-src 'none'; script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval'; connect-src 'self'
```

| 指定 | 理由 |
|---|---|
| `default-src 'none'` | 明示していない種類の読み込みは、すべて禁止します。 |
| `connect-src 'self' blob: data:` | fetch / XHR / WebSocket は自サイトのみ。自サイトにもファイルを受け取る仕組みはありません。`blob:` `data:` はブラウザ内のメモリを読むためのもので（glTF の埋め込みデータ、選んだファイルから作った Blob URL）、外部には出ていきません。 |
| `script-src 'self' 'wasm-unsafe-eval'` | スクリプトは自サイトのみ。`'wasm-unsafe-eval'` は WebAssembly（OpenCascade、libheif、JPEG XL、PDF.js の一部）のコンパイルに必要です。JavaScript の eval は許可していません。 |
| `/occt-worker.js` の `'unsafe-eval'` | **例外はここだけです。** OpenCascade を Emscripten で WASM 化した occt-import-js が、内部で `new Function` を使うためです。この Worker の CSP は `default-src 'none'` と `connect-src 'self'` なので、外部とは通信できません。メイン画面には `'unsafe-eval'` を許可していません。 |
| `media-src 'self' blob:` | 動画・音声を、ブラウザ内で作った `blob:` URL で再生するためです。外部の URL は対象外です。 |
| `img-src 'self' data: blob:` | 復号した画像や PDF の表示用です。メール本文の外部画像（開封確認の追跡画像など）は、ここで読み込みを止めます。 |
| `worker-src 'self' blob:` | 解析用の Web Worker（PDF.js、OpenCascade、U3D、HEIC）用です。 |
| `frame-src 'self' blob: data:` | メール本文を、スクリプトを無効にした sandbox の iframe（srcdoc）に表示するためです。 |
| `style-src 'self' 'unsafe-inline'` | React などのインライン style 用です。スタイルからは通信できません（`img-src` / `font-src` の制限を受けます）。 |
| `form-action 'none'` `base-uri 'none'` `object-src 'none'` `frame-ancestors 'none'` | フォーム送信・base の書き換え・プラグイン・他サイトへの埋め込みを禁止します。 |

### Cloudflare Web Analytics の扱い
このドメイン（a-ef.com ゾーン）では Cloudflare Web Analytics が有効なため、通常は HTML に `static.cloudflareinsights.com` の計測スクリプトが自動で挿入されます。このサイトでは次の 2 つで止めています。
- 全パスに `Cache-Control: no-transform` を付け、Cloudflare に HTML を書き換えさせません（自動挿入されないことを E2E テストで確認しています）。
- 万一挿入されても、CSP の `script-src 'self'` が外部スクリプトの実行を止めます。

### ブラウザ内での保存（IndexedDB のタブ単位セッション）
再読み込みしても表示が消えないよう、開いたファイルを**このタブの間だけ**保存します（`src/session.ts`）。
- タブごとのランダムなセッション ID（`crypto.randomUUID()`）を `sessionStorage` に保存します。sessionStorage はタブを閉じると消えます。
- ファイル本体（`File` / `Blob`）・名前・ZIP やメールから開いた階層は、IndexedDB（DB 名 `local-viewer-session`）に、このセッション ID をキーにして保存します。`localStorage` と Cookie は使いません。
- 開いている間は 15 秒ごとに更新時刻を記録し、**起動するたびに、ほかのセッションのうち 45 秒以上更新がないもの（閉じたタブ）を削除**します。再読み込みと、タブを閉じたことはブラウザでは見分けられないため、閉じたときにはすぐ消さず、次に開いたときに消します。
- 画面の「閉じる／消去」を押すと、すぐに削除します。

## 社内サーバーに置く
ビルドした `dist/` を、そのまま静的ファイルとして置くだけです。追加の設定や準備は要りません。Cloudflare などの特定のサービスにも依存しません。
```bash
npm ci
npm run build      # dist/ ができます（Node.js 20 以上）
```
- `dist/` を Web サーバー（nginx・Apache・IIS・社内のファイルサーバーの Web 公開など）のドキュメントルートか、任意のサブフォルダーではないルートに置きます（パスは `/` 始まりで書いています）。
- 確認だけなら `cd dist && python3 -m http.server 8080` で `http://localhost:8080/` を開けます。
- 外部への通信はありません。解析ツール・CDN・外部フォント・アップデート確認は入っておらず、HTML に埋め込んだ CSP（`connect-src 'self'` など）が外部への通信をブラウザ側でも止めます。インターネットにつながらないネットワークでも全機能が動きます。
- ファイルは利用者のブラウザ内で処理され、サーバーには送られません（サーバー側に置くプログラムはありません）。
- MIME タイプ: `.wasm` は `application/wasm`、`.mjs` は `text/javascript` で配信してください（nginx・Apache・Python の http.server の標準設定はこのとおりです。古い IIS は MIME の追加が必要です）。
- ヘッダーも付けたい場合（任意）は、`dist/_headers` の内容をそのサーバーの設定に書き写します（`Content-Security-Policy` と `frame-ancestors 'none'`、`X-Content-Type-Options: nosniff` など）。付けなくても、上の `<meta>` の CSP で外部通信は止まります。
- 開発時の `npm ci` だけは、npm レジストリ（と `xlsx` の配布元 cdn.sheetjs.com）からパッケージを取得します。動かすときには通信しません。

## 設置先ごとの追加スクリプト（site.js）
`public/site.js` は空の差し込み口です（何もしません）。設置先で独自の処理を足したいときだけ、`dist/site.js` を差し替えます。
- アプリは操作のたびに `window` へ `lv:event` イベント（`detail: { name, params }`、ファイル名や中身は含みません）を出すだけで、自分では何も送りません。
- `window.lvSite.home(要素, 言語)` を定義すると、トップ画面の末尾にその内容を表示します。
- 公開サイト view.a-ef.com では、このファイルで匿名の利用統計（自サイトの `/api/m` 経由で Google アナリティクス 4 に転送）と「利用統計について」の説明・停止スイッチを足しています。これはこのリポジトリには含めていません。Do Not Track / グローバル・プライバシー・コントロールを有効にしている場合や、停止スイッチをオンにした場合は送りません。

## 公開サイトがこのソースと同じかを確かめる手順
ビルドは再現できるようにしています（Node.js 20.19.2、`package-lock.json` 固定、ビルドしたコミットの埋め込み）。

1. 画面下に表示されたコミット（例: `1a2b3c4d5e6f`）を確認します。
2. 同じコミットを取得してビルドします。
   ```bash
   git clone https://github.com/grok-prtex/local-viewer && cd local-viewer
   git checkout <コミット>
   npm ci
   SITE_ORIGIN=https://view.a-ef.com npm run build   # 最後に dist の全ファイルの SHA-256 を表示し、dist/build-manifest.sha256 に保存します
   ```
3. 公開サイトと比べます。
   ```bash
   node scripts/verify-live.mjs https://view.a-ef.com
   ```
   `SITE_ORIGIN` を付けると、公開サイト用の canonical・OGP・`sitemap.xml` が入ります（付けないビルドにはどの URL も入りません）。
   すべてのファイルをダウンロードして SHA-256 を比べ、`一致 N / 不一致 0` と表示されれば同じです。設置先ごとに差し替える `site.js` だけは比べず、公開中の中身を読める URL を表示します。公開中の `/build-manifest.sha256` とも比べ、CSP ヘッダーの値も表示します（`_headers` はファイルとしては配信されないため、ヘッダーで確認します）。CDN のキャッシュに古いファイルが残っていても正しく比べられるように、各リクエストには `?verify=<時刻>` を付けています。

キャッシュ方針：ファイル名にハッシュが入る `/static/*` は 1 年 immutable、それ以外（HTML・Worker・WASM など名前が固定のファイル）は `no-cache` で毎回再検証します。Worker はさらに `?v=<コミット>` 付きで読み込むため、デプロイ直後でも古い Worker は使われません。
4. リリースごとのハッシュ一覧は `releases/<コミット>.sha256` にもあります。GitHub Actions 用のワークフロー（`ci/github-actions-build.yml`、同じ手順でビルドしてハッシュを表示）を用意しています。`.github/workflows/` に置くと push のたびに動きます（現在のデプロイ用トークンには workflow 権限がないため、有効化は保守者が行います）。

## 開発
```bash
npm ci
npm run dev        # 開発サーバー
npm test           # ユニットテスト（形式判定、U3D 復号など）
npm run build      # dist/ に出力し、ハッシュ一覧を作ります
npx playwright test   # E2E（vite preview に本番と同じ CSP を適用。外部通信がないことも確認）
```

## デプロイ（view.a-ef.com）
`SITE_ORIGIN=https://view.a-ef.com npm run build` でビルドし、`dist/site.js` を公開サイト用のもの（このリポジトリ外で管理）に差し替えて、Cloudflare Pages（プロジェクト `local-viewer`）にデプロイします。カスタムドメイン `view.a-ef.com` は、Cloudflare Pages のカスタムドメインと CNAME（`view` → `local-viewer.pages.dev`）で設定しています。

## 対象外（MVP）
AI 要約、OCR、編集、保存、変換、寸法測定（BIM の 2 点間の距離だけは 2026-11-03 ユーザー承認で対象）、図面比較、注釈、会員登録。
