// vite build のあとに、形式ごとの紹介ページを dist に書き出します（静的 HTML、インラインスクリプトなし）。
// SITE_ORIGIN（例: https://example.com）を指定したときだけ、canonical・OGP 画像・パンくずの構造化データ・sitemap.xml と robots.txt の Sitemap 行を入れます。
// 指定しなければ絶対 URL は一切入れません（社内サーバーなどに置く場合はそのままで構いません）
import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, appendFileSync } from 'node:fs';
import { PAGES } from './lp-data.mjs';
import { LANDING } from './landing-data.mjs';
import { EXTRA } from './landing-extra.mjs';
import { MORE } from './landing-more.mjs';
import { topContent } from './top-content.mjs';
import { alsoText, FORMAT_COUNT } from './format-count.mjs';
import { writeTrustPages } from './trust-pages.mjs';
import { writeSitemapPage } from './sitemap-page.mjs';
import { writeFaqPage } from './faq-page.mjs';
import { writeNotFoundPage } from './not-found-page.mjs';
import { topEnglish, landingEnglish } from './static-en.mjs';
import { otherFormatCount } from './format-count.mjs';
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
const VERSION = readFileSync(new URL('../VERSION', import.meta.url), 'utf8').trim();
const VERSION_DATE = ((readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8').match(/^## \S+（(\d{4}-\d{2}-\d{2})）/m)) ?? [])[1] ?? '';
const today = (() => { try { return execSync('git log -1 --format=%cs').toString().trim(); } catch { return '2026-01-01'; } })();

function shell({ path, title, desc, body, jsonld, canonical = path, suffix = true, extraHead = '', bodyAttr = '' }) {
  const url = ORIGIN + path;
  return `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}${suffix ? ' | なんでもローカルビューア' : ''}</title>
<meta name="description" content="${esc(desc)}">
${ORIGIN ? `<link rel="canonical" href="${ORIGIN + canonical}">\n` : ''}<meta name="referrer" content="no-referrer">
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
${extraHead}</head>
<body${bodyAttr}>
<header class="lp-top"><a class="brand" href="/"><img src="/favicon.svg" alt="" width="22" height="22">なんでもローカルビューア</a><nav><a href="/formats/">対応形式の案内</a></nav></header>
<main class="lp">
${body}
</main>
<footer class="lp-foot"><span>a-ef · ユーティリティを、すぐに。</span><span><a href="/">ビューアを開く</a> · <a href="/formats/">対応形式の案内</a> · <a href="/about-files/">ファイルの扱い</a> · <a href="/changes/">更新履歴</a> · <a href="/faq/">よくある質問</a> · <a href="/contact/">お問い合わせ</a> · <a href="/terms/">利用規約</a> · <a href="/privacy/">プライバシーポリシー</a> · <a href="/sitemap/">サイトマップ</a> · <a href="https://github.com/grok-prtex/local-viewer" rel="noopener">ソースコード（GitHub）</a></span><span class="lp-ver">版 ${VERSION} · ${VERSION_DATE}</span></footer>
</body>
</html>
`;
}
const crumbs = (items) => (!ORIGIN ? null : { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: items.map(([name, path], i) => ({ '@type': 'ListItem', position: i + 1, name, item: ORIGIN + path })) });
const related = (except, group) => `<ul class="related">${LANDING.filter((p) => p.slug !== except).sort((a, b) => (b.group === group) - (a.group === group)).map((p) => `<li><a href="/formats/${p.slug}/">${esc(p.label)}<span class="mono">${p.exts.map((x) => '.' + x).join(' ')}</span></a></li>`).join('')}</ul>`;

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
<ol class="steps"><li><a href="/">なんでもローカルビューア</a>を開きます。</li><li>${esc(p.name)} のファイル（<span class="exts">${p.exts.map((x) => '.' + x).join(' / ')}</span>）を画面にドロップするか、「ファイルを選ぶ」から選びます。</li><li>その場で表示されます。「閉じる／消去」を押すと、ブラウザ内に一時保存したファイルもすぐに消去します。</li></ol>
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
  // 入口ページにする形式は、このあと本体アプリ入りのページで上書きします
  if (!LANDING.some((l) => l.slug === p.slug)) {
    writeFileSync(dist + path + 'index.html', shell({ path, title: p.title, desc: p.desc, body, jsonld }));
    urls.push({ loc: ORIGIN + path, pri: '0.7' });
  }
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
// 形式ごとの入口ページ（/formats/pdf/ など）。本体のアプリ（index.html と同じスクリプト）を読み込み、このページの上でファイルを開けるようにします。
// 説明・できること・よくある質問は静的 HTML として書き出すので、JavaScript を実行しないクローラーにも読めます。
{
  const appScripts = [...index.matchAll(/<script type="module"[^>]*><\/script>/g)].map((m) => m[0]).join('\n');
  const appCss = [...index.matchAll(/<link rel="stylesheet"[^>]*>/g)].map((m) => m[0]).join('\n');
  const themeInit = '<script src="/theme-init.js"><\/script>';
  const links = (except) => '<ul class="related">' + LANDING.filter((l) => l.slug !== except).map((l) => '<li><a href="/formats/' + l.slug + '/">' + esc(l.label) + '<span class="mono">' + l.exts.map((x) => '.' + x).join(' ') + '</span></a></li>').join('') + '</ul>';
  for (const l of LANDING) {
    const path = '/formats/' + l.slug + '/';
    const url = ORIGIN + path;
    const exts = l.exts.map((x) => '.' + x).join(' ');
    const old = PAGES.find((q) => q.slug === l.slug);
    const info = (old?.trouble ? '<h2>うまく開けないとき</h2>\n<dl class="faq">' + old.trouble.map(([q, a]) => '<dt>' + esc(q) + '</dt><dd>' + esc(a) + '</dd>').join('') + '</dl>\n' : '')
      + (ORIGIN && old?.articles ? '<h2>技術的な解説</h2>\n<ul>' + old.articles.map(([t, u]) => '<li><a href="' + esc(u) + '">' + esc(t) + '</a></li>').join('') + '</ul>\n' : '');
    const x = EXTRA[l.slug] ?? {};
    const labelOf = (slug) => LANDING.find((q) => q.slug === slug);
    const rel = (x.related ?? []).map(labelOf).filter(Boolean);
    const body = '<div class="landing-intro lp" lang="ja">\n'
      + '<p class="crumbs"><a href="/">トップ</a> › <a href="/formats/">対応形式の案内</a> › ' + esc(l.label) + '</p>\n'
      + '<p class="lp-code">' + esc(l.group) + ' · ' + exts + '</p>\n'
      + '<h1>' + esc(l.h1) + '</h1>\n'
      + '<p class="lead">' + esc(l.lead) + '</p>\n'
      + '<p class="landing-also" lang="ja" data-testid="landing-also">' + esc(alsoText(l.name, l.exts)) + ' <a href="/formats/">対応形式の一覧</a></p>\n'
      + '<noscript><p class="note">このページでファイルを開くには、ブラウザの JavaScript を有効にしてください。</p></noscript>\n'
      + '</div>\n'
      + '<div id="root"></div>\n'
      + '<div class="landing-doc lp" lang="ja">\n'
      + (x.about ? '<h2>' + esc(l.name) + ' ファイルとは</h2>\n' + x.about.map((t) => '<p>' + esc(t) + '</p>\n').join('') : '')
      + '<figure class="shot"><img src="/seo-img/' + l.slug + '.png" width="1280" height="860" loading="lazy" alt="' + esc(l.label) + 'でファイルを開いた画面"><figcaption>' + esc(x.screen ?? '') + '</figcaption></figure>\n'
      + (MORE[l.slug]?.tips ? '<h2>' + esc(l.name) + ' を表示するときの補足</h2>\n' + MORE[l.slug].tips.map((t) => '<p>' + esc(t) + '</p>\n').join('') : '')
      + (MORE[l.slug]?.scene ? '<p>' + esc(MORE[l.slug].scene) + '</p>\n' : '')
      + (MORE[l.slug]?.scene2 ? '<p>' + esc(MORE[l.slug].scene2) + '</p>\n' : '')
      + (MORE[l.slug]?.scene3 ? '<p>' + esc(MORE[l.slug].scene3) + '</p>\n' : '')
      + '<h2>できること</h2>\n<ul class="can">' + l.can.map((c) => '<li>' + esc(c) + '</li>').join('') + '</ul>\n'
      + '<h2>開き方の手順</h2>\n<ol class="steps">' + (x.steps ?? []).map((t) => '<li>' + esc(t) + '</li>').join('') + '</ol>\n'
      + (x.problems ? '<h2>よくある困りごと</h2>\n<dl class="faq">' + x.problems.map(([q, a]) => '<dt>' + esc(q) + '</dt><dd>' + esc(a) + '</dd>').join('') + '</dl>\n' : '')
      + info
      + (x.limits ? '<h2>対応していないこと・制限</h2>\n<ul class="can">' + x.limits.map((t) => '<li>' + esc(t) + '</li>').join('') + '</ul>\n' : '')
      + '<h2>ファイルを送らないしくみ</h2>\n<p>読み込んだファイルは、お使いのブラウザの中だけで解析して表示します。ファイルをサーバーへアップロードすることは一切ありません。再読み込みしても表示が消えないよう、開いたファイルはこのタブを閉じるまでブラウザ内（IndexedDB）に一時的に残し、「閉じる／消去」を押すとすぐに消去します。通信の制限はブラウザのセキュリティ設定（Content-Security-Policy）でも強制しています。</p>\n'
      + '<h2>よくある質問</h2>\n<dl class="faq">' + l.faq.map(([q, a]) => '<dt>' + esc(q) + '</dt><dd>' + esc(a) + '</dd>').join('') + '</dl>\n'
      + (rel.length ? '<h2>関連する形式</h2>\n<ul class="related">' + rel.map((o) => '<li><a href="/formats/' + o.slug + '/">' + esc(o.label) + '<span class="mono">' + o.exts.map((e) => '.' + e).join(' ') + '</span></a></li>').join('') + '</ul>\n' : '')
      + '<h2>ほかの形式のビューア</h2>\n' + links(l.slug) + '\n'
      + '<p class="note"><a href="/">なんでもローカルビューアのトップ</a> · <a href="/formats/">対応形式の案内</a></p>\n'
      + '</div>\n'
      + landingEnglish(l, otherFormatCount(l.exts));
    const jsonld = [
      ORIGIN ? { '@context': 'https://schema.org', '@type': 'WebApplication', name: l.label + '（なんでもローカルビューア）', url, description: l.desc, applicationCategory: 'UtilitiesApplication', operatingSystem: 'Any (web browser)', inLanguage: 'ja', isAccessibleForFree: true, browserRequirements: 'Requires JavaScript', offers: { '@type': 'Offer', price: '0', priceCurrency: 'JPY' } } : null,
      crumbs([['トップ', '/'], ['対応形式の案内', '/formats/'], [l.label, path]]),
      { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: [...l.faq, ...((EXTRA[l.slug] ?? {}).problems ?? [])].map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) },
    ];
    const html = shell({
      path, title: l.title + '｜なんでもローカルビューア', desc: l.desc, body, jsonld, suffix: false,
      bodyAttr: ' class="landing" data-landing="' + l.slug + '"',
      extraHead: themeInit + '\n' + appCss + '\n' + appScripts + '\n',
    })
      // 入口ページは本体アプリの画面なので、紹介ページ用の lp.js ではなく本体と同じテーマ初期化を使います
      .replace('<script src="/lp.js"><\/script>\n', '')
      .replace(/<header class="lp-top">[\s\S]*?<\/header>\n/, '')
      .replace('<main class="lp">\n', '')
      .replace('\n</main>\n<footer', '\n<footer');
    mkdirSync(dist + path, { recursive: true });
    writeFileSync(dist + path + 'index.html', html);
    urls.push({ loc: url, pri: '0.8' });
  }
}
writeNotFoundPage({ dist, shell });
urls.push(writeFaqPage({ dist, shell, origin: ORIGIN, crumbs }));
urls.push(writeSitemapPage({ dist, shell, origin: ORIGIN, crumbs }));
urls.push(...writeTrustPages({ dist, shell, origin: ORIGIN, formatCount: FORMAT_COUNT }));
if (ORIGIN) {
appendFileSync(dist + 'robots.txt', `\nSitemap: ${ORIGIN}/sitemap.xml\n`);
writeFileSync(dist + 'sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `  <url><loc>${u.loc}</loc><lastmod>${today}</lastmod><priority>${u.pri}</priority></url>`).join('\n')}
</urlset>
`);
}
console.log(`入口ページ ${LANDING.length} 件を書き出しました`);
console.log(`紹介ページ ${PAGES.length + 1} 件を書き出しました` + (ORIGIN ? `（sitemap.xml ${urls.length} URL、${ORIGIN}）` : '（SITE_ORIGIN 未指定のため、絶対 URL と sitemap.xml は入れていません）'));

// トップページに、JavaScript なしでも読める本文を入れます（#root の外なので、アプリの起動後も残ります）
{
  const f = dist + 'index.html';
  const html = readFileSync(f, 'utf8');
  if (html.includes('<!--top-content-->')) writeFileSync(f, html.replace('<!--top-content-->', topContent() + topEnglish(FORMAT_COUNT)));
}
