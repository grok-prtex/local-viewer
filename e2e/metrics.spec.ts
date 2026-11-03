import { test, expect } from '@playwright/test';
import path from 'node:path';

/**
 * 利用統計（/api/m → GA4）の公開テスト。/api/m は Pages Functions なので本番（BASE_URL 指定時）だけで動かします。
 * 自動テストでは通常送信しないため、確認用フラグ（lv-metrics-force / lv-metrics-debug）で GA4 の検証用エンドポイントに送り、
 * 検証エラーがないこと・ファイル名を送っていないこと・外部通信とコンソールエラーがないことを確かめます（集計には入りません）。
 */
test.skip(!process.env.BASE_URL, '本番 URL（BASE_URL）を指定したときだけ動かします');

test('利用統計：同じサイトにだけ送り、GA4 の検証を通る', async ({ page, baseURL }) => {
  const out: string[] = []; const bodies: string[] = []; const statuses: number[] = [];
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (u.protocol !== 'data:' && u.protocol !== 'blob:' && u.origin !== new URL(baseURL!).origin) out.push('外部通信 ' + r.url());
    if (u.pathname === '/api/m') bodies.push(r.postData() ?? '');
  });
  page.on('response', (r) => { if (new URL(r.url()).pathname === '/api/m') statuses.push(r.status()); });
  page.on('pageerror', (e) => out.push('pageerror ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') out.push(m.text()); });
  await page.goto('/');
  await page.evaluate(() => { localStorage.setItem('lv-metrics-force', '1'); localStorage.setItem('lv-metrics-debug', '1'); });
  await page.reload();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __lvMetricsLast?: { validation?: { validationMessages?: unknown[] } } }).__lvMetricsLast?.validation?.validationMessages?.length), { timeout: 15000 }).toBe(0);
  await expect(page.getByTestId('privacy-note')).toContainText('ファイル名やファイルの中身は送りません');
  await page.evaluate(() => { (window as unknown as { __lvMetricsLast?: unknown }).__lvMetricsLast = undefined; });
  await page.getByTestId('file-input').setInputFiles(path.resolve('tests/fixtures/sample.stl'));
  await expect.poll(() => bodies.some((b) => b.includes('"file_open"')), { timeout: 60000 }).toBe(true);
  const fo = JSON.parse(bodies.find((b) => b.includes('"file_open"'))!);
  expect(fo.events[0].params).toMatchObject({ file_ext: 'stl', result: 'ok', open_via: 'picker' });
  for (const b of bodies) expect(b).not.toContain('sample');
  await expect.poll(() => page.evaluate(() => (window as unknown as { __lvMetricsLast?: { validation?: { validationMessages?: unknown[] } } }).__lvMetricsLast?.validation?.validationMessages?.length), { timeout: 15000 }).toBe(0);
  expect(statuses.every((s) => s === 200)).toBe(true);
  await page.evaluate(() => { localStorage.removeItem('lv-metrics-force'); localStorage.removeItem('lv-metrics-debug'); });
  expect(out).toEqual([]);
});
