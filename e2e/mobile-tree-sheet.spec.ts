import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';

const ACC = path.resolve('../acceptance');
const STEP = path.join(ACC, 'files/step__as1-oc-214.step');

async function openModel(page: Page, file: string) {
  await page.goto('/');
  await page.getByTestId('file-input').setInputFiles(file);
  await expect(page.locator('[data-testid="three-host"][data-rendered="true"]')).toBeVisible({ timeout: 60000 });
  await page.waitForTimeout(1200);
}

async function tapPart(page: Page): Promise<boolean> {
  const bb = (await page.locator('[data-testid="three-host"]').boundingBox())!;
  for (const fy of [0.5, 0.42, 0.58, 0.35, 0.65]) for (const fx of [0.5, 0.4, 0.6, 0.3, 0.7]) {
    await page.touchscreen.tap(bb.x + bb.width * fx, bb.y + bb.height * fy);
    await page.waitForTimeout(200);
    if (await page.getByTestId('picked').count()) return true;
  }
  return false;
}

async function swipe(page: Page, x: number, y0: number, y1: number) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: y0 }] });
  for (let i = 1; i <= 6; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y0 + ((y1 - y0) * i) / 6 }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(400);
}

test.describe('スマホ：部品ツリーの下から出るシート', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('普段は下のバーだけ。押すと半分のシートが開き、閉じるボタン・外側・下払いで閉じる', async ({ page }) => {
    await openModel(page, STEP);
    const bar = page.getByTestId('tree-bar');
    await expect(bar).toBeVisible();
    await expect(bar).toContainText('部品 · 18');
    await expect(page.getByTestId('tree-sheet')).toHaveCount(0);
    // ツリーはページの流れに入らないので、ページの高さは画面の数倍にならない
    expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThan(844 * 2.2);
    const bb = (await bar.boundingBox())!;
    expect(bb.y + bb.height).toBeLessThanOrEqual(844);
    expect(bb.y).toBeGreaterThan(844 - 80);

    await bar.tap();
    const sheet = page.getByTestId('tree-sheet');
    await expect(sheet).toBeVisible();
    await expect(sheet).toHaveAttribute('data-state', 'half');
    const sb = (await sheet.boundingBox())!;
    expect(sb.height).toBeGreaterThan(844 * 0.4);
    expect(sb.height).toBeLessThan(844 * 0.6);
    expect(Math.round(sb.y + sb.height)).toBe(844);
    // 行の高さは 40px 前後
    const rb = (await sheet.locator('.tree-row').first().boundingBox())!;
    expect(rb.height).toBeGreaterThanOrEqual(38);
    expect(rb.height).toBeLessThanOrEqual(42);

    // つまみで高くし、もう一度で半分に戻す
    await page.getByTestId('tree-grab').tap();
    await expect(sheet).toHaveAttribute('data-state', 'full');
    await expect.poll(async () => (await sheet.boundingBox())!.height).toBeGreaterThan(844 * 0.85);
    await page.getByTestId('tree-grab').tap();
    await expect(sheet).toHaveAttribute('data-state', 'half');

    await page.getByTestId('tree-sheet-close').tap();
    await expect(sheet).toHaveCount(0);
    await expect(bar).toBeVisible();

    await bar.tap();
    await expect(sheet).toBeVisible();
    await page.touchscreen.tap(195, 120);
    await expect(sheet).toHaveCount(0);

    await bar.tap();
    await expect(sheet).toBeVisible();
    const gb = (await page.getByTestId('tree-grab').boundingBox())!;
    await swipe(page, 195, gb.y + 10, gb.y + 160);
    await expect(sheet).toHaveCount(0);
    await expect(bar).toBeVisible();
  });

  test('バーを上に払うと開き、上に払うと高くなる', async ({ page }) => {
    await openModel(page, STEP);
    const bb = (await page.getByTestId('tree-bar').boundingBox())!;
    await swipe(page, bb.x + bb.width / 2, bb.y + bb.height / 2, bb.y + bb.height / 2 - 80);
    const sheet = page.getByTestId('tree-sheet');
    await expect(sheet).toHaveAttribute('data-state', 'half');
    const gb = (await page.getByTestId('tree-grab').boundingBox())!;
    await swipe(page, 195, gb.y + 10, gb.y + 10 - 90);
    await expect(sheet).toHaveAttribute('data-state', 'full');
    const gb2 = (await page.getByTestId('tree-grab').boundingBox())!;
    await swipe(page, 195, gb2.y + 10, gb2.y + 120);
    await expect(sheet).toHaveAttribute('data-state', 'half');
  });

  test('3D で部品を選ぶとバーに名前が出て、ページは動かず、シートを開くと該当行が光っている', async ({ page }) => {
    await openModel(page, STEP);
    expect(await tapPart(page)).toBe(true);
    const name = (await page.getByTestId('picked').innerText()).replace('選択中：', '').trim();
    const barSel = page.getByTestId('tree-bar-sel');
    await expect(barSel).toBeVisible();
    await expect(barSel).toHaveText('選択中：' + name);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    await page.getByTestId('tree-bar').tap();
    const sel = page.locator('[data-testid="tree-sheet"] .tree-row.sel');
    await expect(sel).toHaveCount(1);
    await expect(sel).toContainText(name);
    await expect(sel).toBeInViewport();
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
  });

  test('3D PDF（PRC、部品 94）: 深い階層でも名前は 1 行で、シートの中だけがスクロールする', async ({ page }) => {
    await openModel(page, path.join(ACC, 'files/prc-gear-box.pdf'));
    await page.getByTestId('tree-bar').tap();
    const sheet = page.getByTestId('tree-sheet');
    await expect(sheet).toBeVisible();
    for (let k = 0; k < 3; k++) {
      const tw = sheet.locator('button.twisty[aria-expanded=false]');
      const c = await tw.count();
      for (let i = c - 1; i >= 0; i--) await tw.nth(i).click().catch(() => {});
    }
    await page.getByTestId('tree-grab').tap();
    await expect(sheet).toHaveAttribute('data-state', 'full');
    const rows = sheet.locator('.tree-row');
    expect(await rows.count()).toBeGreaterThan(50);
    const heights = await rows.evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height));
    expect(Math.max(...heights)).toBeLessThanOrEqual(42);
    const wrap = await sheet.locator('.tree-name').evaluateAll((els) => els.filter((e) => getComputedStyle(e).whiteSpace !== 'nowrap').length);
    expect(wrap).toBe(0);
    const body = sheet.locator('.tree-sheet-body');
    expect(await body.evaluate((e) => e.scrollHeight > e.clientHeight)).toBe(true);
    await body.evaluate((e) => { e.scrollTop = 400; });
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
  });

  test('英語表示でもバーとシートの文言が英語になる', async ({ page }) => {
    await page.goto('/');
    await page.getByTestId('lang-en').click();
    await page.getByTestId('file-input').setInputFiles(STEP);
    await expect(page.locator('[data-testid="three-host"][data-rendered="true"]')).toBeVisible({ timeout: 60000 });
    const bar = page.getByTestId('tree-bar');
    await expect(bar).toContainText('Parts · 18');
    await expect(bar).toHaveAttribute('aria-label', 'Open parts tree');
    await bar.tap();
    await expect(page.getByTestId('tree-sheet-close')).toHaveText('Close');
  });
});

test.describe('PC：部品ツリーは今までどおり横に出る', () => {
  test('1280px ではバーもシートも出ない', async ({ page }) => {
    await openModel(page, STEP);
    await expect(page.getByTestId('model-tree')).toBeVisible();
    await expect(page.getByTestId('tree-bar')).toHaveCount(0);
    await expect(page.locator('.tree-sheet')).toHaveCount(0);
  });
});
