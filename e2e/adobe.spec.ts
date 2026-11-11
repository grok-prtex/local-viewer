import { test, expect, type Page, type Request } from '@playwright/test';
import { readFileSync, writeFileSync, mkdirSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { makeLargePsd } from '../tests/helpers/makeLargePsd';

const FX = path.resolve('tests/fixtures');
const SHOTS = process.env.SHOTS_DIR ?? path.resolve('../shots');
mkdirSync(SHOTS, { recursive: true });

function watch(page: Page, base: string) {
  const reqs: Request[] = []; const problems: string[] = [];
  page.on('request', (r) => reqs.push(r));
  page.on('console', (m) => { if (/Content.Security.Policy|Refused to/i.test(m.text())) problems.push(m.text()); });
  return {
    problems,
    assertClean(fixture: string) {
      const bytes = readFileSync(path.isAbsolute(fixture) ? fixture : path.join(FX, fixture));
      const probe = bytes.subarray(0, Math.min(64, bytes.length)).toString('latin1');
      for (const r of reqs) {
        const u = new URL(r.url());
        if (u.protocol === 'data:' || u.protocol === 'blob:') continue;
        expect(u.origin, `外部通信: ${r.url()}`).toBe(new URL(base).origin);
        expect(r.method(), `GET 以外: ${r.url()}`).toBe('GET');
        expect(r.postDataBuffer(), `本文つき: ${r.url()}`).toBeNull();
        expect(r.url().includes(fixture)).toBeFalsy();
        expect(decodeURIComponent(r.url()).includes(probe.slice(0, 16))).toBeFalsy();
      }
    },
  };
}

test('対応形式に Photoshop（PSD / PSB）がある', async ({ page, baseURL }) => {
  const w = watch(page, baseURL!);
  await page.goto('/');
  await expect(page.getByText('Photoshop（PSD / PSB）')).toBeVisible();
  await expect(page.locator('.formats li', { hasText: 'Photoshop（PSD / PSB）' }).locator('.exts')).toContainText('.psd');
  await expect(page.locator('.formats li', { hasText: 'Photoshop（PSD / PSB）' }).locator('.exts')).toContainText('.psb');
  await expect(page.getByText('準備中')).toHaveCount(0);
  w.assertClean('adobe/groups.psd'); expect(w.problems).toEqual([]);
});

test('.psd でレイヤーを非表示にすると近似表示になり、元に戻せる', async ({ page, baseURL }) => {
  const w = watch(page, baseURL!);
  await page.goto('/');
  await page.getByTestId('file-input').setInputFiles(path.join(FX, 'adobe/groups.psd'));
  await expect(page.getByTestId('img-dims')).toContainText('300 × 200', { timeout: 30000 });
  await expect(page.getByTestId('img')).toBeVisible();
  await expect(page.getByTestId('psd-layers')).toBeVisible();
  await expect(page.getByTestId('psd-layers-toggle')).toContainText('レイヤー（');
  await expect(page.getByRole('checkbox', { name: 'Group 2' })).not.toBeChecked();
  await expect(page.getByRole('checkbox', { name: 'Layer 1' })).toBeChecked();
  const src1 = await page.getByTestId('img').getAttribute('src');
  await page.screenshot({ path: `${SHOTS}/adobe-psd.png` });
  await page.getByRole('checkbox', { name: 'Layer 1' }).uncheck();
  await expect(page.getByTestId('psd-approx')).toBeVisible({ timeout: 30000 });
  await expect(page.getByTestId('psd-approx')).toContainText('近似表示');
  await expect.poll(async () => page.getByTestId('img').getAttribute('src'), { timeout: 30000 }).not.toBe(src1);
  await page.screenshot({ path: `${SHOTS}/adobe-psd-hidden.png` });
  await page.getByTestId('psd-reset').click();
  await expect(page.getByTestId('psd-approx')).toHaveCount(0);
  await expect(page.getByRole('checkbox', { name: 'Layer 1' })).toBeChecked();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: '全体表示' }).click();
  await expect(page.getByTestId('img')).toBeVisible();
  await expect(page.getByTestId('psd-layers-toggle')).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/adobe-psd-mobile.png`, fullPage: true });
  w.assertClean('adobe/groups.psd'); expect(w.problems).toEqual([]);
});

test('.psb の統合画像とレイヤーパネル', async ({ page, baseURL }) => {
  const w = watch(page, baseURL!);
  await page.goto('/');
  await page.getByTestId('file-input').setInputFiles(path.join(FX, 'adobe/src.psb'));
  await expect(page.getByTestId('img-dims')).toContainText('413 × 413', { timeout: 30000 });
  await expect(page.getByTestId('img')).toBeVisible();
  await expect(page.getByTestId('psd-layers')).toBeVisible();
  await expect(page.getByRole('checkbox', { name: 'Layer 1' })).toBeChecked();
  const src1 = await page.getByTestId('img').getAttribute('src');
  await page.getByRole('checkbox', { name: 'Layer 1' }).uncheck();
  await expect(page.getByTestId('psd-approx')).toBeVisible({ timeout: 30000 });
  await expect.poll(async () => page.getByTestId('img').getAttribute('src'), { timeout: 30000 }).not.toBe(src1);
  await page.getByTestId('psd-reset').click();
  await expect(page.getByTestId('psd-approx')).toHaveCount(0);
  await page.screenshot({ path: `${SHOTS}/adobe-psb.png` });
  w.assertClean('adobe/src.psb'); expect(w.problems).toEqual([]);
});

test('大きなイラスト相当の PSD（6000×8000・100 レイヤー）をスマホ幅で切り替えられる', async ({ page, baseURL }) => {
  test.setTimeout(360_000);
  await page.setViewportSize({ width: 390, height: 844 });
  const tmp = path.join(os.tmpdir(), `lv-large-${Date.now()}.psd`);
  writeFileSync(tmp, makeLargePsd({ width: 6000, height: 8000, layers: 100 }));
  const w = watch(page, baseURL!);
  try {
    await page.goto('/');
    await page.getByTestId('file-input').setInputFiles(tmp);
    await expect(page.getByTestId('img-dims')).toContainText('6000 × 8000', { timeout: 120000 });
    await expect(page.getByTestId('img')).toBeVisible();
    await expect(page.getByText('レイヤーの画像データが大きすぎるため')).toHaveCount(0);
    const top = page.getByRole('checkbox', { name: 'L99' });
    await expect(top).toBeEnabled();
    await expect(top).toBeChecked();
    const src1 = await page.getByTestId('img').getAttribute('src');
    await top.uncheck();
    await expect(page.getByTestId('psd-approx')).toBeVisible({ timeout: 30000 });
    await expect(page.getByText('レイヤーを読み込んでいます…')).toHaveCount(0, { timeout: 300000 });
    await expect.poll(async () => page.getByTestId('img').getAttribute('src'), { timeout: 30000 }).not.toBe(src1);
    await expect(page.getByTestId('img')).toBeVisible();
    await page.screenshot({ path: `${SHOTS}/adobe-psd-large-mobile.png` });
    w.assertClean(tmp);
    expect(w.problems).toEqual([]);
  } finally {
    try { unlinkSync(tmp); } catch { /* ignore */ }
  }
});
