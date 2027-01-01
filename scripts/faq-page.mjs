// よくある質問（/faq/）。質問と答えは画面の表示と構造化データの両方で使います。
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const version = (name) => createHash('sha256').update(readFileSync(new URL('../public/' + name, import.meta.url))).digest('hex').slice(0, 12);

const faq = [
  ['ファイルはアップロードされますか。', 'いいえ。読み込んだファイルは、お使いのブラウザの中だけで解析して表示します。サーバーへ送ることはありません。'],
  ['インストールや会員登録は必要ですか。', '必要ありません。Chrome、Edge、Safari、Firefox などのブラウザで開けます。スマートフォンのブラウザでも使えます。'],
  ['PDF ビューワーとして使えますか。', 'はい。PDF をドロップするとページを表示し、拡大・縮小や幅に合わせる表示ができます。3D モデル入りの PDF は 3D で表示します。'],
  ['STEP や DXF などの CAD データも開けますか。', 'はい。STEP・IGES・STL・DXF のほか、IFC、OBJ、glTF / GLB、3MF、PLY などを表示できます。DWG には対応していません。'],
  ['Word や Excel のファイルは開けますか。', 'Word・Excel・PowerPoint のファイルには対応していません。PDF で書き出したファイルなら表示できます。'],
  ['ファイルを編集できますか。', 'できません。表示専用で、編集・変換・保存の機能はありません。'],
  ['開いたファイルはどこに残りますか。', '再読み込みしても表示が消えないよう、このタブを閉じるまでブラウザ内（IndexedDB）に一時的に残します。「閉じる／消去」を押すとすぐに消去し、タブを閉じれば消えます。'],
];

const groups = [
  { id: 'usage', title: 'ご利用の始め方とできること', items: [1, 5] },
  { id: 'formats', title: '開けるファイル', items: [2, 3, 4] },
  { id: 'files', title: 'ファイルの扱い', items: [0, 6] },
];

export function writeFaqPage({ dist, shell, origin, crumbs }) {
  const path = '/faq/';
  const body = '<p class="crumbs"><a href="/">トップ</a> › よくある質問</p>\n'
    + '<p class="lp-code">FAQ</p><h1>よくある質問</h1>\n'
    + '<p class="lead">なんでもローカルビューアの使い方、開けるファイル、ファイルの扱いについて、よくいただく質問をまとめました。</p>\n'
    + '<nav class="fq-jump" aria-label="質問の分類">' + groups.map((g) => '<a href="#' + g.id + '">' + esc(g.title) + '</a>').join('') + '</nav>\n'
    + groups.map((g) => '<section class="fq-section" id="' + g.id + '" aria-labelledby="' + g.id + '-title"><h2 id="' + g.id + '-title">' + esc(g.title) + '</h2><dl>'
      + g.items.map((i) => '<div class="fq-item"><dt><span class="fq-mark" aria-hidden="true">Q</span><span>' + esc(faq[i][0]) + '</span></dt><dd><span class="fq-mark" aria-hidden="true">A</span><span>' + esc(faq[i][1]) + '</span></dd></div>').join('')
      + '</dl></section>').join('\n')
    + '\n<aside class="fq-contact"><div><h2>ここにないご質問について</h2><p>解決しないことがあれば、お問い合わせからお知らせください。</p></div><a href="/contact/">お問い合わせ</a></aside>\n';
  const ordered = groups.flatMap((g) => g.items.map((i) => faq[i]));
  let html = shell({
    path,
    title: 'よくある質問',
    desc: 'なんでもローカルビューアのよくある質問です。インストールや会員登録の要否、PDF・STEP・DXF など開けるファイル、編集の可否、ファイルをアップロードしないことについて説明します。',
    body,
    jsonld: [
      crumbs([['トップ', '/'], ['よくある質問', path]]),
      { '@context': 'https://schema.org', '@type': 'FAQPage', ...(origin ? { url: origin + path } : {}), mainEntity: ordered.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) },
    ],
    extraHead: '<link rel="stylesheet" href="/faq.css?v=' + version('faq.css') + '">\n',
  });
  html = html.replace('<main class="lp">', '<main class="lp lp-faq">')
    .replace('<link rel="stylesheet" href="/lp.css">', '<link rel="stylesheet" href="/lp.css?v=' + version('lp.css') + '">');
  mkdirSync(dist + path, { recursive: true });
  writeFileSync(dist + path + 'index.html', html);
  return { loc: origin + path, pri: '0.6' };
}
