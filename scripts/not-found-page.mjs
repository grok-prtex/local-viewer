// 存在しないページに表示する 404 ページ。サイトマップには載せません。
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const version = (name) => createHash('sha256').update(readFileSync(new URL('../public/' + name, import.meta.url))).digest('hex').slice(0, 12);

const links = [
  ['/formats/', '対応形式の案内', 'PDF・STEP・DXF などの使い方をご案内します。'],
  ['/faq/', 'よくある質問', '使い方とファイルの取り扱いを説明します。'],
  ['/sitemap/', 'サイトマップ', 'サイト内の全ページをご覧いただけます。'],
  ['/contact/', 'お問い合わせ', 'リンク切れのご報告やご要望を受け付けます。'],
];

export function writeNotFoundPage({ dist, shell }) {
  const body = `<section class="nf-intro" aria-labelledby="nf-title">
<div class="nf-code" aria-hidden="true">404</div>
<div class="nf-message">
<h1 id="nf-title">ページが見つかりません</h1>
<p class="lead">ページの URL が変わったか、URL を入力し間違えた可能性があります。URL をご確認のうえ、下記のページからお進みください。</p>
<a class="nf-home" href="/"><span>トップ（ファイルを開く）</span><span class="nf-arrow" aria-hidden="true">→</span></a>
</div>
</section>
<nav class="nf-next" aria-labelledby="nf-next-title">
<h2 id="nf-next-title">ほかのページを見る</h2>
<ul class="nf-links">
${links.map(([href, title, desc]) => `<li><a href="${href}"><span class="nf-link-title">${title}</span><span class="nf-link-desc">${desc}</span><span class="nf-arrow" aria-hidden="true">→</span></a></li>`).join('\n')}
</ul>
</nav>`;

  const html = shell({
    path: '/404.html',
    title: 'ページが見つかりません',
    desc: 'お探しのページは見つかりませんでした。URL をご確認いただくか、トップページやほかの案内からお進みください。',
    body,
    jsonld: [],
    bodyAttr: ' class="not-found"',
    extraHead: '<meta name="robots" content="noindex">\n<link rel="stylesheet" href="/404.css?v=' + version('404.css') + '">\n',
  })
    .replace(/<link rel="canonical"[^>]*>\n/, '')
    .replace(/<meta property="og:url"[^>]*>\n/, '')
    .replace('<main class="lp">', '<main class="lp lp-404">')
    .replace('<link rel="stylesheet" href="/lp.css">', '<link rel="stylesheet" href="/lp.css?v=' + version('lp.css') + '">')
    .replace('<script src="/lp.js"></script>', '<script src="/lp.js?v=' + version('lp.js') + '"></script>');
  writeFileSync(dist + '404.html', html);
}
