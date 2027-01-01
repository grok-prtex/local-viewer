import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';

const ACC = path.resolve('../acceptance');
const treeSel = (page: Page) => page.locator(`.tree .tree-row.sel`);

async function openModel(page: Page, file: string) {
  await page.goto('/');
  await page.getByTestId('file-input').setInputFiles(file);
  await expect(page.locator('[data-testid="three-host"][data-rendered="true"]')).toBeVisible({ timeout: 60000 });
  await page.waitForTimeout(1200);
}

/** 画面上の格子点を順にクリックし、部品が選べたらその位置を返します */
async function clickPart(page: Page, tap = false): Promise<{ x: number; y: number } | null> {
  const host = page.locator('[data-testid="three-host"]');
  await host.scrollIntoViewIfNeeded();
  const bb = (await host.boundingBox())!;
  for (const fy of [0.5, 0.42, 0.58, 0.35, 0.65]) for (const fx of [0.5, 0.4, 0.6, 0.3, 0.7]) {
    const x = bb.x + bb.width * fx, y = bb.y + bb.height * fy;
    if (tap) await page.touchscreen.tap(x, y); else await page.mouse.click(x, y);
    await page.waitForTimeout(150);
    if (await page.getByTestId('picked').count()) return { x, y };
  }
  return null;
}

async function emptyPoint(page: Page) {
  const bb = (await page.locator('[data-testid="three-host"]').boundingBox())!;
  return { x: bb.x + 6, y: bb.y + 6 };
}

test.describe('3D の部品選択と部品ツリーの連動', () => {
  test('STEP: クリックで選んだ部品がツリーで光り、空白クリックで消える', async ({ page }) => {
    await openModel(page, path.join(ACC, 'files/step__as1-oc-214.step'));
    await expect(page.getByTestId('model-tree')).toBeVisible();
    await expect(treeSel(page)).toHaveCount(0);
    expect(await clickPart(page)).not.toBeNull();
    const name = (await page.getByTestId('picked').innerText()).replace('選択中：', '').trim();
    await expect(treeSel(page)).toHaveCount(1);
    await expect(treeSel(page)).toContainText(name);
    await expect(treeSel(page)).toHaveAttribute('aria-current', 'true');
    const e = await emptyPoint(page);
    await page.mouse.click(e.x, e.y);
    await expect(treeSel(page)).toHaveCount(0);
  });

  test('STEP: ドラッグで回転しても選ばれない（元の位置に戻るドラッグも）', async ({ page }) => {
    await openModel(page, path.join(ACC, 'files/step__as1-oc-214.step'));
    const pt = await clickPart(page);
    expect(pt).not.toBeNull();
    const e = await emptyPoint(page);
    await page.mouse.click(e.x, e.y);
    await expect(treeSel(page)).toHaveCount(0);
    await page.mouse.move(pt!.x, pt!.y); await page.mouse.down();
    await page.mouse.move(pt!.x + 60, pt!.y + 30, { steps: 8 });
    await page.mouse.move(pt!.x, pt!.y, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(200);
    await expect(page.getByTestId('picked')).toHaveCount(0);
    await expect(treeSel(page)).toHaveCount(0);
  });

  test('3D PDF（PRC）: 折りたたまれた部品を選ぶと親が開いて見える位置に出る', async ({ page }) => {
    await openModel(page, path.join(ACC, 'files/prc-gear-box.pdf'));
    const rows0 = await page.locator('[data-testid="model-tree"] .tree-row').count();
    const bb = (await page.locator('[data-testid="three-host"]').boundingBox())!;
    let found = false;
    for (let fy = 0.3; fy <= 0.7 && !found; fy += 0.05) for (let fx = 0.3; fx <= 0.7 && !found; fx += 0.05) {
      await page.mouse.click(bb.x + bb.width * fx, bb.y + bb.height * fy);
      await page.waitForTimeout(150);
      const s = await treeSel(page).allInnerTexts();
      if (s.length && !s[0].includes('Gehaeuse(Gehaeuse)')) found = true;
    }
    expect(found).toBe(true);
    expect(await page.locator('[data-testid="model-tree"] .tree-row').count()).toBeGreaterThan(rows0);
    await expect(treeSel(page)).toBeInViewport();
  });

  const formats: [string, string][] = [
    ['GLB', path.join(ACC, 'newfmt/glb__CesiumMilkTruck.glb')],
    ['3MF', path.join(ACC, 'newfmt/3mf__cube_gears.3mf')],
    ['OBJ', path.join(ACC, 'newfmt/obj__male02.obj')],
    ['U3D', path.join(ACC, 'files/u3d__malte.u3d')],
  ];
  for (const [label, file] of formats) {
    test(label + ': 部品を選ぶとツリーの該当部品が光る', async ({ page }) => {
      await openModel(page, file);
      await expect(page.getByTestId('model-tree')).toBeVisible();
      expect(await clickPart(page)).not.toBeNull();
      await expect(treeSel(page)).toHaveCount(1);
    });
  }
});

test.describe('3D の部品選択と部品ツリーの連動（スマホ）', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test('STEP: タップで選ぶとツリーが光り、ドラッグでは選ばれない', async ({ page }) => {
    await openModel(page, path.join(ACC, 'files/step__as1-oc-214.step'));
    const pt = await clickPart(page, true);
    expect(pt).not.toBeNull();
    // スマホではツリーは下のシートに入っているので、バーから開いて確かめます
    await expect(page.getByTestId('tree-bar-sel')).toBeVisible();
    expect(await page.evaluate(() => window.scrollY)).toBeLessThan(20); // テストの tap が要素を画面に入れるための小さな移動は除く
    await page.getByTestId('tree-bar').tap();
    await expect(treeSel(page)).toHaveCount(1);
    await page.getByTestId('tree-sheet-close').tap();
    const e = await emptyPoint(page);
    await page.touchscreen.tap(e.x, e.y);
    await expect(treeSel(page)).toHaveCount(0);
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', pts: { x: number; y: number }[]) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
    await touch('touchStart', [pt!]);
    for (let i = 1; i <= 5; i++) await touch('touchMove', [{ x: pt!.x + 8 * i, y: pt!.y + 4 * i }]);
    for (let i = 4; i >= 0; i--) await touch('touchMove', [{ x: pt!.x + 8 * i, y: pt!.y + 4 * i }]);
    await touch('touchEnd', []);
    await page.waitForTimeout(300);
    await expect(page.getByTestId('picked')).toHaveCount(0);
    await expect(page.getByTestId('tree-bar-sel')).toHaveCount(0);
  });
});
