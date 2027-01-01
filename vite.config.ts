import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';

// 画面に表示するコミット（未コミットの変更があれば -dirty を付けます）
const commit = (() => {
  try {
    const h = execSync('git rev-parse --short=12 HEAD').toString().trim();
    const dirty = execSync('git status --porcelain --untracked-files=no').toString().trim();
    return dirty ? h + '-dirty' : h;
  } catch { return 'unknown'; }
})();

// public/_headers（Cloudflare Pages 形式）の CSP をローカル preview でも同じように適用します
function pagesHeaders(): Plugin {
  const rules: { path: string; csp: string }[] = [];
  let cur = '';
  for (const line of readFileSync('public/_headers', 'utf8').split('\n')) {
    if (/^\S/.test(line)) cur = line.trim();
    const m = line.match(/^\s+Content-Security-Policy: (.*)/);
    if (m) rules.push({ path: cur, csp: m[1] });
  }
  const pick = (url: string) => {
    let csp = '';
    for (const r of rules) if (r.path === '/*' || url.split('?')[0] === r.path) csp = r.csp;
    return csp;
  };
  return {
    name: 'pages-headers',
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => { res.setHeader('Content-Security-Policy', pick(req.url ?? '/')); next(); });
    },
  };
}

/** public/_headers の全体向け CSP（frame-ancestors は meta では効かないため除きます） */
export function metaCsp(): string {
  let cur = '', csp = '';
  for (const line of readFileSync('public/_headers', 'utf8').split('\n')) {
    if (/^\S/.test(line)) cur = line.trim();
    const m = line.match(/^\s+Content-Security-Policy: (.*)/);
    if (m && cur === '/*') csp = m[1];
  }
  return csp.split(';').map((d) => d.trim()).filter((d) => d && !d.startsWith('frame-ancestors')).join('; ');
}

/**
 * ビルドした index.html に、
 * - CSP の meta を入れます（どの静的サーバーに置いても、ヘッダー設定なしで外部通信を禁止するため）
 * - SITE_ORIGIN（例: https://example.com）を指定したときだけ、絶対 URL が必要な canonical・OGP 画像・構造化データを入れます。
 *   指定しなければ入れません（社内サーバーなどに置く場合はそのままで構いません）
 */
function siteHtml(): Plugin {
  const origin = (process.env.SITE_ORIGIN ?? '').replace(/\/$/, '');
  if (origin && !/^https:\/\/[a-z0-9.-]+$/.test(origin)) throw new Error('SITE_ORIGIN は https://ホスト名 の形で指定してください');
  const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
  return {
    name: 'site-html',
    apply: 'build',
    transformIndexHtml(html) {
      html = html.replace('<!--csp-->', `<meta http-equiv="Content-Security-Policy" content="${esc(metaCsp())}" />`);
      const seo = !origin ? '' : [
        `<link rel="canonical" href="${origin}/" />`,
        `<meta property="og:url" content="${origin}/" />`,
        `<meta property="og:image" content="${origin}/og.png" />`,
        '<meta property="og:image:width" content="1200" />',
        '<meta property="og:image:height" content="630" />',
        '<meta name="twitter:card" content="summary_large_image" />',
        `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@type': 'WebApplication', name: 'なんでもローカルビューア', url: origin + '/', description: 'PDF ビューワー、STEP・DXF・3MF・STL などの CAD・3D ビューアとして、インストール不要・アップロードなしでブラウザだけで開ける無料ビューアです。IFC・HEIC・PSD・メール・表データ・ZIP にも対応。登録不要です。', applicationCategory: 'UtilitiesApplication', operatingSystem: 'Any (web browser)', inLanguage: ['ja', 'en'], isAccessibleForFree: true, offers: { '@type': 'Offer', price: '0', priceCurrency: 'JPY' } }).replace(/</g, '\\u003c')}</script>`,
      ].join('\n    ');
      return html.replace('<!--site-seo-->', seo);
    },
  };
}

// 画面のフッターに出す版と更新日（VERSION と CHANGELOG.md の最新項目から読みます）
const version = readFileSync('VERSION', 'utf8').trim();
const versionDate = (() => { const m = readFileSync('CHANGELOG.md', 'utf8').match(/^## \S+（(\d{4}-\d{2}-\d{2})）/m); return m ? m[1] : ''; })();

export default defineConfig({
  plugins: [react(), pagesHeaders(), siteHtml()],
  define: { __COMMIT__: JSON.stringify(commit), __VERSION__: JSON.stringify(version), __VERSION_DATE__: JSON.stringify(versionDate), 'process.env': {}, global: 'globalThis' },
  resolve: { alias: { buffer: 'buffer/', process: 'process/browser' } },
  build: { target: 'es2022', chunkSizeWarningLimit: 2000, assetsDir: 'static' },
  test: { include: ['src/**/*.test.ts'] },
} as never);
