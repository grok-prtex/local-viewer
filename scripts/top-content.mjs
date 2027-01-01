
// トップページ（/）の静的な本文。JavaScript を実行しなくても読めるように index.html に入れ、
// アプリが起動したあとも #root の外に残して表示します（形式ごとの入口ページと同じ考え方）。
import { LANDING } from './landing-data.mjs';
import { readFileSync } from 'node:fs';
// src/detect.ts の FORMATS から、表示名・分類・拡張子を読み取ります（TypeScript を直接 import しないため）
const FORMATS = readFileSync(new URL('../src/detect.ts', import.meta.url), 'utf8').split('\n').filter((line) => line.includes('ready: true') && line.includes('label:')).map((line) => ({ label: (line.match(/label: '([^']+)'/) ?? [])[1], group: (line.match(/group: '([^']+)'/) ?? [])[1], exts: [...((line.match(/exts: \[([^\]]*)\]/) ?? [])[1] ?? '').matchAll(/'([^']+)'/g)].map((x) => x[1]) })).filter((f) => f.label && f.group);

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const GROUPS = [['Office', 'Office'], ['Mail', 'メール'], ['CAD', 'CAD'], ['BIM', 'BIM'], ['Image', '画像'], ['Media', '動画・音声'], ['Archive', '圧縮ファイル'], ['Font', 'フォント'], ['Text', 'テキスト'], ['Code', 'プログラム']];
const linkFor = (f) => LANDING.find((l) => l.exts.some((x) => f.exts.includes(x)) && !(l.slug === '3d-pdf') && !(l.slug === '3d-model'));

export function topContent() {
  const groups = GROUPS.map(([g, label]) => {
    const items = FORMATS.filter((f) => f.group === g);
    if (!items.length) return '';
    return '<div class="group"><div class="label mono">' + esc(label) + '</div><ul>' + items.map((f) => {
      const l = linkFor(f);
      const name = l ? '<a href="/formats/' + l.slug + '/">' + esc(f.label) + '</a>' : esc(f.label);
      return '<li><span class="fmt">' + name + '</span><span class="mono exts">' + f.exts.map((x) => '.' + esc(x)).join(' ') + '</span></li>';
    }).join('') + '</ul></div>';
  }).join('\n');
  const entries = LANDING.map((l) => '<li><a href="/formats/' + l.slug + '/">' + esc(l.label) + '<span class="mono">' + l.exts.map((x) => '.' + x).join(' ') + '</span></a></li>').join('');
  const faq = [
    ['ファイルはアップロードされますか。', 'いいえ。読み込んだファイルは、お使いのブラウザの中だけで解析して表示します。サーバーへ送ることはありません。'],
    ['インストールや会員登録は必要ですか。', '必要ありません。Chrome、Edge、Safari、Firefox などのブラウザで開けます。スマートフォンのブラウザでも使えます。'],
    ['PDF ビューワーとして使えますか。', 'はい。PDF をドロップするとページを表示し、拡大・縮小や幅に合わせる表示ができます。3D モデル入りの PDF は 3D で表示します。'],
    ['STEP や DXF などの CAD データも開けますか。', 'はい。STEP・IGES・STL・DXF のほか、IFC、OBJ、glTF / GLB、3MF、PLY などを表示できます。DWG には対応していません。'],
    ['Word や Excel のファイルは開けますか。', 'Word・Excel・PowerPoint のファイルには対応していません。PDF で書き出したファイルなら表示できます。'],
    ['ファイルを編集できますか。', 'できません。表示専用で、編集・変換・保存の機能はありません。'],
    ['開いたファイルはどこに残りますか。', '再読み込みしても表示が消えないよう、このタブを閉じるまでブラウザ内（IndexedDB）に一時的に残します。「閉じる／消去」を押すとすぐに消去し、タブを閉じれば消えます。'],
  ];
  return '<section class="top-doc lp" lang="ja" data-top-doc>\n'
    + '<h1>なんでもローカルビューア：PDF・STEP・DXF などをインストール不要・アップロードなしでブラウザで開く</h1>\n'
    + '<p class="lead">PDF ビューワー、STEP ビューア、DXF ビューア、3MF ビューアなどとして使える、ブラウザだけで動くファイルビューアです。ファイルを画面にドロップすると、その場で表示します。ファイルをサーバーへアップロードしないので、社外に出せない図面や書類の確認にも使えます。登録は不要で、無料で使えます。</p>\n'
    + '<h2>できること</h2>\n<ul class="can">'
    + ['PDF のページ表示、拡大・縮小、3D PDF（U3D・PRC）の 3D 表示', 'STEP・IGES の 3D CAD データを、部品ツリー付きで 3D 表示', 'DXF 図面の表示、レイヤーの切り替え、モデル空間とレイアウトの切り替え', 'STL・3MF・OBJ・glTF / GLB・PLY の 3D モデル表示', 'IFC（BIM）の建物モデルの表示、要素の属性確認、断面表示', 'HEIC・TIFF・PSD など、標準のビューアでは開きにくい画像の表示', 'CSV・SQLite・Parquet・Access のデータを表として表示し、並べ替え・絞り込み', 'MSG・EML のメールの本文と添付ファイルの表示', 'ZIP・7z・tar の中身を展開せずに一覧表示'].map((t) => '<li>' + t + '</li>').join('')
    + '</ul>\n'
    + '<h2>使い方</h2>\n<ol class="steps"><li>このページの上にある枠にファイルをドロップするか、「ファイルを選択」から選びます。スマートフォンでは枠をタップしてファイルを選びます。</li><li>ファイルの形式を自動で判定し、その場で表示します。</li><li>見終わったら「閉じる／消去」を押します。ブラウザ内に一時的に残したファイルも消去されます。</li></ol>\n'
    + '<noscript><div class="groups">\n' + groups + '\n</div></noscript>\n'
    + '<h2>形式ごとのビューア</h2>\n<ul class="related">' + entries + '</ul>\n'
    + '<h2>スマートフォンでの利用</h2>\n<p>スマートフォンやタブレットのブラウザでも使えます。ファイルを選ぶときは、ドロップ枠をタップして、ファイルアプリや写真アプリから選びます。3D モデルでは、1 本指で回転、2 本指で移動と拡大縮小ができます。3D の部品ツリーは、画面下のバーから開くシートにまとめてあり、バーには部品数と選択中の部品名が出ます。</p>\n<p>画面右上の設定で、テーマ（自動・ライト・ダーク）と言語（日本語・English）を切り替えられます。設定は、ブラウザにテーマと言語の値だけを保存します。ファイルの中身は保存しません。</p>\n'
    + '<h2>ファイルの扱い</h2>\n<p>読み込んだファイルは、お使いのブラウザの中だけで解析して表示します。ファイルをサーバーへアップロードすることは一切ありません。通信の制限はブラウザのセキュリティ設定（Content-Security-Policy）でも強制しているため、万一の不具合があってもファイルの内容が外部へ送られることはありません。ブラウザの開発者ツールの「ネットワーク」で、ファイルを開いたときに外部のサイトへ通信していないことを確認できます。</p>\n'
    + '<p>ファイルを残しません。タブを閉じれば、開いた内容も消えます。ファイルを書き換えることもなく、編集も変換もせず、表示のみを行います。</p>\n'
    + '<h2>よくある質問</h2>\n<dl class="faq">' + faq.map(([q, a]) => '<dt>' + esc(q) + '</dt><dd>' + esc(a) + '</dd>').join('') + '</dl>\n'
    + '<p class="note"><a href="/formats/">対応形式の案内</a></p>\n'
    + '</section>';
}
export const TOP_FAQ_NOTE = true;
