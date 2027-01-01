import { test, expect } from '@playwright/test';
import path from 'node:path';

const FX = path.resolve('tests/fixtures');
const PAGES: [string, string, string][] = [
  ['pdf', 'PDF ビューア', 'sample.pdf'],
  ['step', 'STEP ビューア', 'sample.step'],
  ['dxf', 'DXF ビューア', 'sample.dxf'],
  ['3mf', '3MF ビューア', 'newfmt/pyramid_vertexcolor.3mf'],
  ['stl', 'STL ビューア', 'sample.stl'],
  ['ifc', 'IFC ビューア', 'bim/sample-ifc4.ifc'],
  ['heic', 'HEIC ビューア', 'media/sample.heic'],
  ['iges', 'IGES ビューア', 'sample.igs'],
  ['psd', 'PSD ビューア', 'adobe/layers.psd'],
  ['csv', 'CSV ビューア', 'sample.csv'],
  ['archive', 'ZIP ビューア', 'sample.zip'],
  ['msg', 'MSG ビューア', 'sample.msg'],
  ['eml', 'EML ビューア', 'sample.eml'],
  ['sqlite', 'SQLite ビューア', 'sample.sqlite'],
];

for (const [slug, label, fixture] of PAGES) {
  test(`入口ページ /${slug}/ でファイルをその場で開ける`, async ({ page, baseURL }) => {
    const external: string[] = [];
    page.on('request', (r) => { const u = new URL(r.url()); if (!['data:', 'blob:'].includes(u.protocol) && u.origin !== new URL(baseURL!).origin) external.push(r.url()); });
    const res = await page.goto(`/formats/${slug}/`);
    expect(res?.status()).toBe(200);
    await expect(page).toHaveTitle(new RegExp('^' + label + '｜インストール不要・アップロードなしでブラウザで開く｜なんでもローカルビューア$'));
    await expect(page.locator('h1')).toHaveCount(1);
    await expect(page.locator('body > .landing-intro')).toBeVisible();
    await expect(page.locator('body > .landing-doc').locator('dl.faq dt').first()).toBeVisible();
    await page.getByTestId('file-input').setInputFiles(path.join(FX, fixture));
    await expect(page.getByTestId('file-name')).toHaveText(path.basename(fixture), { timeout: 20000 });
    // ファイルを開いたら説明は隠し、ビューアを広く使えます
    await expect(page.locator('body > .landing-doc')).toBeHidden();
    await page.getByTestId('clear').click();
    await expect(page.locator('body > .landing-doc')).toBeVisible();
    expect(external).toEqual([]);
  });
}

test('入口ページは JavaScript なしでも title・見出し・説明・よくある質問が HTML にある', async ({ browser, baseURL }) => {
  const ctx = await browser.newContext({ javaScriptEnabled: false });
  const page = await ctx.newPage();
  for (const slug of ['pdf', 'step', 'dxf', '3mf', 'obj', 'glb', 'tiff']) {
    await page.goto(`${baseURL}/formats/${slug}/`);
    await expect(page).toHaveTitle(/ビューア｜インストール不要・アップロードなしでブラウザで開く｜なんでもローカルビューア$/);
    await expect(page.locator('h1')).toHaveCount(1);
    await expect(page.locator('body > .landing-doc h2', { hasText: 'よくある質問' })).toBeVisible();
    expect(await page.locator('body > .landing-doc dl.faq dt').count()).toBeGreaterThanOrEqual(2);
  }
  await page.goto(`${baseURL}/`);
  await expect(page.locator('h1')).toContainText('PDF');
  await expect(page.locator('.top-doc a[href="/formats/pdf/"]').first()).toHaveCount(1);
  await ctx.close();
});

test('トップページのフッターからサイトマップを経由して形式ごとの入口ページへ行ける', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.top-doc h2', { hasText: '形式ごとのビューア' })).toHaveCount(0);
  await page.getByTestId('sitemap-link').click();
  await expect(page).toHaveURL(/\/sitemap\/$/);
  const links = page.locator('#format-pages a');
  await expect(links).toHaveCount(21);
  await page.locator('#format-pages a[href="/formats/pdf/"]').click();
  await expect(page).toHaveURL(/\/formats\/pdf\/$/);
  await expect(page.locator('body > .landing-intro').locator('h1')).toContainText('PDF ビューア');
});
