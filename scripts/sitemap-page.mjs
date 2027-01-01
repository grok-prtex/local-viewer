// サイト内のページ一覧（/sitemap/）。形式の一覧は landing-data.mjs から作ります。
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { LANDING } from './landing-data.mjs';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const version = (name) => createHash('sha256').update(readFileSync(new URL('../public/' + name, import.meta.url))).digest('hex').slice(0, 12);

const GROUPS = [
  { id: 'pdf', title: 'PDF', desc: '文書や3Dモデル入りのPDF', slugs: ['pdf', '3d-pdf'] },
  { id: 'cad', title: 'CAD・BIM', desc: '設計データ、図面、建物モデル', slugs: ['step', 'iges', 'dxf', 'ifc'] },
  { id: '3d', title: '3Dモデル', desc: '3Dプリントや3D表示に使うデータ', slugs: ['stl', '3mf', 'obj', 'glb', '3d-model'] },
  { id: 'image', title: '画像', desc: '写真、スキャン画像、デザインデータ', slugs: ['heic', 'tiff', 'psd'] },
  { id: 'data', title: '表・データベース', desc: '表形式のデータやデータベース', slugs: ['csv', 'sqlite', 'parquet', 'access'] },
  { id: 'mail', title: 'メール・圧縮ファイル', desc: 'メール本文と圧縮ファイルの中身', slugs: ['msg', 'eml', 'archive'] },
];

const item = (href, title, desc, ext = '') =>
  '<li><a href="' + href + '"><span class="sm-name">' + esc(title) + '<span class="sm-arrow" aria-hidden="true">›</span></span>'
  + (desc ? '<span class="sm-desc">' + esc(desc) + '</span>' : '')
  + (ext ? '<span class="sm-ext mono">' + esc(ext) + '</span>' : '')
  + '</a></li>';

export function writeSitemapPage({ dist, shell, origin, crumbs }) {
  const known = new Set(GROUPS.flatMap((g) => g.slugs));
  const rest = LANDING.filter((l) => !known.has(l.slug)).map((l) => l.slug);
  const groups = [...GROUPS, ...(rest.length ? [{ id: 'other', title: 'そのほかの形式', desc: '', slugs: rest }] : [])];
  const formatGroups = groups.map((g) => {
    const list = g.slugs.map((s) => LANDING.find((l) => l.slug === s)).filter(Boolean);
    if (!list.length) return '';
    return '<section class="sm-card" aria-labelledby="sm-' + g.id + '"><div class="sm-card-head"><h3 id="sm-' + g.id + '">' + esc(g.title) + '</h3><span class="sm-count">' + list.length + 'ページ</span></div>'
      + '<ul>' + list.map((l) => item('/formats/' + l.slug + '/', l.label, '', l.exts.map((x) => '.' + x).join(' '))).join('') + '</ul></section>';
  });
  const columnIds = [['pdf', '3d', 'image'], ['cad', 'data', 'mail', ...(rest.length ? ['other'] : [])]];
  const formatColumns = columnIds.map((ids) => '<div class="sm-col">' + ids.map((id) => formatGroups[groups.findIndex((g) => g.id === id)]).join('') + '</div>').join('');

  const body = '<p class="crumbs"><a href="/">トップ</a> › サイトマップ</p>'
    + '<div class="sm-intro"><div><p class="lp-code">SITEMAP</p><h1>サイトマップ</h1></div>'
    + '<p class="lead">このサイトのページを一覧にしています。</p></div>'
    + '<nav class="sm-jump" aria-label="このページの項目"><a href="#main-pages">主なページ</a><a href="#format-pages">形式ごとのページ</a><a href="#support-pages">サポートとサイトの情報</a></nav>'
    + '<section class="sm-section" id="main-pages" aria-labelledby="sm-main"><h2 id="sm-main">主なページ</h2><ul class="sm-main">'
    + item('/', 'トップ（ビューア）', 'ファイルの形式を自動で判定し、ブラウザの中で表示します。')
    + item('/formats/', '対応形式の案内', '形式ごとの表示方法と、できることを案内します。')
    + '</ul></section>'
    + '<section class="sm-section" id="format-pages" aria-labelledby="sm-formats"><h2 id="sm-formats">形式ごとのページ</h2>'
    + '<p class="sm-section-lead">各ページでは、その形式の説明と使い方を読めます。その場でファイルを開くこともでき、ほかの対応形式のファイルも表示できます。</p>'
    + '<div class="sm-grid">' + formatColumns + '</div></section>'
    + '<section class="sm-section" id="support-pages" aria-labelledby="sm-support"><h2 id="sm-support">サポートとサイトの情報</h2><ul class="sm-support">'
    + item('/faq/', 'よくある質問', '使い方、開けるファイル、ファイルの扱いについての質問と答えです。')
    + item('/contact/', 'お問い合わせ', '不具合のご報告やご要望をお送りいただけます。')
    + item('/about-files/', 'ファイルの扱い', 'アップロードしないしくみを説明します。')
    + item('/changes/', '更新履歴', '主な更新を、新しい順に載せています。')
    + item('/terms/', '利用規約', 'このサイトをご利用いただく際の条件です。')
    + item('/privacy/', 'プライバシーポリシー', 'アクセス解析やお問い合わせの情報の扱いです。')
    + '<li><a href="/sitemap/" aria-current="page"><span class="sm-name">サイトマップ<span class="sm-current">現在のページ</span></span><span class="sm-desc">このサイトのページを一覧でご覧いただけます。</span></a></li>'
    + '</ul></section>';

  const path = '/sitemap/';
  let html = shell({
    path,
    title: 'サイトマップ',
    desc: 'なんでもローカルビューアのサイトマップです。PDF・CAD・3Dモデル・画像・データベース・メールなどのビューアと、お問い合わせ、ファイルの扱い、利用規約、プライバシーポリシーのページを一覧でご覧いただけます。',
    body,
    jsonld: [crumbs([['トップ', '/'], ['サイトマップ', path]])],
    extraHead: '<link rel="stylesheet" href="/sitemap.css?v=' + version('sitemap.css') + '">\n',
  });
  html = html.replace('<main class="lp">', '<main class="lp lp-sitemap">')
    .replace('<link rel="stylesheet" href="/lp.css">', '<link rel="stylesheet" href="/lp.css?v=' + version('lp.css') + '">');
  mkdirSync(dist + path, { recursive: true });
  writeFileSync(dist + path + 'index.html', html);
  return { loc: origin + path, pri: '0.5' };
}
