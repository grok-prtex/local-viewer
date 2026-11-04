// vite build のあとに、形式ごとの紹介ページを dist に書き出します（静的 HTML、インラインスクリプトなし）。
// SITE_ORIGIN（例: https://example.com）を指定したときだけ、canonical・OGP 画像・パンくずの構造化データ・sitemap.xml と robots.txt の Sitemap 行を入れます。
// 指定しなければ絶対 URL は一切入れません（社内サーバーなどに置く場合はそのままで構いません）
import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, appendFileSync } from 'node:fs';
import { PAGES } from './lp-data.mjs';
const ORIGIN = (process.env.SITE_ORIGIN ?? '').replace(/\/$/, '');
if (ORIGIN && !/^https:\/\/[a-z0-9.-]+$/.test(ORIGIN)) throw new Error('SITE_ORIGIN は https://ホスト名 の形で指定してください');
const dist = new URL('../dist/', import.meta.url).pathname;
const index = readFileSync(dist + 'index.html', 'utf8');
const css = index.match(/<link rel="stylesheet"[^>]*href="([^"]+)"/)[1];
// CSP はビルドした index.html と同じもの（どのサーバーに置いても外部通信を禁止します）
const csp = index.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const ld = (o) => `<script type="application/ld+json">${JSON.stringify(o).replace(/</g, '\\u003c')}</script>`;
// 再現可能なビルドのため、日付はコミットの日付を使います
const today = (() => { try { return execSync('git log -1 --format=%cs').toString().trim(); } catch { return '2026-01-01'; } })();

function shell({ path, title, desc, body, jsonld }) {
  const url = ORIGIN + path;
  return `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} | なんでもローカルビューア</title>
<meta name="description" content="${esc(desc)}">
${ORIGIN ? `<link rel="canonical" href="${url}">\n` : ''}<meta name="referrer" content="no-referrer">
<meta name="theme-color" content="#FBFBF9" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#0D0F11" media="(prefers-color-scheme: dark)">
<meta property="og:type" content="website">
<meta property="og:site_name" content="なんでもローカルビューア（a-ef）">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:locale" content="ja_JP">
${ORIGIN ? `<meta property="og:url" content="${url}">
<meta property="og:image" content="${ORIGIN}/og.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">` : ''}
<link rel="icon" type="image/svg+xml" href="/favicon.svg">
<link rel="apple-touch-icon" href="/icon-180.png">
<link rel="manifest" href="/manifest.webmanifest">
<link rel="stylesheet" href="${css}">
<link rel="stylesheet" href="/lp.css">
<script src="/lp.js"></script>
<script src="/site.js"></script>
${jsonld.filter(Boolean).map(ld).join('\n')}
</head>
<body>
<header class="lp-top"><a class="brand" href="/"><img src="/favicon.svg" alt="" width="22" height="22">なんでもローカルビューア</a><nav><a href="/formats/">対応形式の案内</a></nav></header>
<main class="lp">
${body}
</main>
<footer class="lp-foot"><span>a-ef · ユーティリティを、すぐに。</span><span><a href="/">ビューアを開く</a> · <a href="/formats/">対応形式の案内</a> · <a href="https://github.com/grok-prtex/local-viewer" rel="noopener">ソースコード（GitHub）</a></span></footer>
</body>
</html>
`;
}
const crumbs = (items) => (!ORIGIN ? null : { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: items.map(([name, path], i) => ({ '@type': 'ListItem', position: i + 1, name, item: ORIGIN + path })) });
const related = (except, group) => `<ul class="related">${PAGES.filter((p) => p.slug !== except).sort((a, b) => (b.group === group) - (a.group === group)).map((p) => `<li><a href="/formats/${p.slug}/">${esc(p.name)}<span class="mono">${p.exts.map((x) => '.' + x).join(' ')}</span></a></li>`).join('')}</ul>`;

const urls = [{ loc: ORIGIN + '/', pri: '1.0' }, { loc: ORIGIN + '/formats/', pri: '0.8' }];
for (const p of PAGES) {
  const path = `/formats/${p.slug}/`;
  const body = `<p class="crumbs"><a href="/">トップ</a> › <a href="/formats/">対応形式の案内</a> › ${esc(p.name)}</p>
<p class="lp-code">${esc(p.group)} · ${p.exts.map((x) => '.' + x).join(' ')}</p>
<h1>${esc(p.title)}</h1>
<p class="lead">${esc(p.lead)}</p>
<a class="cta" href="/">ビューアを開いて ${esc(p.name)} を表示する</a>
<p class="note">無料・登録不要です。ファイルはアップロードせず、お使いのブラウザの中だけで表示します。</p>
<h2>できること</h2>
<ul class="can">${p.can.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>
<h2>使い方</h2>
<ol class="steps"><li><a href="/">なんでもローカルビューア</a>を開きます。</li><li>${esc(p.name)} のファイル（<span class="exts">${p.exts.map((x) => '.' + x).join(' / ')}</span>）を画面にドロップするか、「ファイルを選択」から選びます。</li><li>その場で表示されます。「閉じる／消去」を押すと、ブラウザ内に一時保存したファイルもすぐに消去します。</li></ol>
<h2>ファイルを送らないしくみ</h2>
<p>読み込んだファイルは、お使いのブラウザの中だけで解析して表示します。ファイルをサーバーへアップロードすることは一切ありません。通信の制限はブラウザのセキュリティ設定（Content-Security-Policy）でも強制しています。ソースコードは公開しており、公開中のファイルがソースからビルドしたものと同じかどうかを誰でも確かめられます。</p>
${p.trouble ? `<h2>うまく開けないとき</h2>
<dl class="faq">${p.trouble.map(([q, a]) => `<dt>${esc(q)}</dt><dd>${esc(a)}</dd>`).join('')}</dl>
` : ''}<h2>よくある質問</h2>
<dl class="faq">${p.faq.map(([q, a]) => `<dt>${esc(q)}</dt><dd>${esc(a)}</dd>`).join('')}</dl>
${ORIGIN && p.articles ? `<h2>技術的な解説</h2>
<ul>${p.articles.map(([t, u]) => `<li><a href="${esc(u)}">${esc(t)}</a></li>`).join('')}</ul>
` : ''}<h2>ほかの対応形式</h2>
${related(p.slug, p.group)}`;
  const jsonld = [
    crumbs([['トップ', '/'], ['対応形式の案内', '/formats/'], [p.name, path]]),
    { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: p.faq.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) },
  ];
  mkdirSync(dist + path, { recursive: true });
  writeFileSync(dist + path + 'index.html', shell({ path, title: p.title, desc: p.desc, body, jsonld }));
  urls.push({ loc: ORIGIN + path, pri: '0.7' });
}
// 一覧ページ
{
  const path = '/formats/';
  const body = `<p class="crumbs"><a href="/">トップ</a> › 対応形式の案内</p>
<p class="lp-code">FORMATS</p>
<h1>対応形式の案内</h1>
<p class="lead">なんでもローカルビューアは、CAD・BIM・3D・メール・画像・データベース・圧縮ファイルなど、ふだん開くのに専用ソフトが必要なファイルを、ブラウザだけで表示します。形式ごとに、できることと使い方をまとめました。</p>
<a class="cta" href="/">ビューアを開く</a>
<p class="note">ここにない形式も多数対応しています。一覧はビューアのトップ画面をご覧ください。</p>
<h2>形式ごとの案内</h2>
${related('')}`;
  mkdirSync(dist + path, { recursive: true });
  writeFileSync(dist + path + 'index.html', shell({ path, title: '対応形式の案内（CAD・BIM・3D・メール・画像・データ）', desc: 'STEP・IGES・STL・IFC・DXF・3D PDF・MSG・EML・HEIC・PSD・ZIP・Parquet・Access などを、アップロードせずブラウザだけで表示する無料ビューアの対応形式の案内です。', body, jsonld: [crumbs([['トップ', '/'], ['対応形式の案内', path]])] }));
}
if (ORIGIN) {
appendFileSync(dist + 'robots.txt', `\nSitemap: ${ORIGIN}/sitemap.xml\n`);
writeFileSync(dist + 'sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `  <url><loc>${u.loc}</loc><lastmod>${today}</lastmod><priority>${u.pri}</priority></url>`).join('\n')}
</urlset>
`);
}
console.log(`紹介ページ ${PAGES.length + 1} 件を書き出しました` + (ORIGIN ? `（sitemap.xml ${urls.length} URL、${ORIGIN}）` : '（SITE_ORIGIN 未指定のため、絶対 URL と sitemap.xml は入れていません）'));
