import { test, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

/** IFC（BIM）表示の公開テスト。fixture は自作の CC0（tests/fixtures/bim）。外部通信とエラーがないことも確かめます */
const FX = path.resolve('tests/fixtures/bim');
const SHOTS = process.env.SHOTS_DIR ?? path.resolve('../shots');
mkdirSync(SHOTS, { recursive: true });

function watch(page: Page, base: string) {
  const out: string[] = [];
  page.on('request', (r) => { const u = new URL(r.url()); if (u.protocol !== 'data:' && u.protocol !== 'blob:' && u.origin !== new URL(base).origin) out.push('外部通信 ' + r.url()); });
  page.on('pageerror', (e) => out.push('pageerror ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' || /Content.Security.Policy|Refused to/i.test(m.text())) out.push(m.text()); });
  return out;
}
async function open(page: Page, name: string) {
  await page.goto('/');
  await page.getByTestId('file-input').setInputFiles(path.join(FX, name));
  await expect(page.locator('[data-testid=three-host][data-rendered=true]')).toBeVisible({ timeout: 60000 });
}

test('IFC4：形状・構造・属性・非表示/これだけ表示・階・断面', async ({ page, baseURL }) => {
  const p = watch(page, baseURL!);
  await open(page, 'sample-ifc4.ifc');
  const v = page.getByTestId('ifc-viewer');
  await expect(v).toHaveAttribute('data-schema', 'IFC4');
  await expect(v).toHaveAttribute('data-elements', '6');
  const tree = page.getByTestId('model-tree');
  await expect(tree).toContainText('テスト計画');
  await expect(tree).toContainText('2階');
  // 1階 → IfcWall → 外壁A を選ぶ
  await tree.locator('.tree-row', { hasText: '1階' }).locator('.twisty').click();
  await tree.locator('.tree-row', { hasText: 'IfcWall' }).locator('.twisty').click();
  await tree.getByRole('button', { name: '外壁A' }).click();
  const props = page.getByTestId('ifc-props');
  await expect(props).toContainText('0nandemoWall0000000001');
  await props.locator('details').evaluateAll((ds) => ds.forEach((d) => ((d as HTMLDetailsElement).open = true)));
  await expect(props).toContainText('Pset_WallCommon');
  await expect(props).toContainText('1時間耐火');
  await expect(props).toContainText('Qto_WallBaseQuantities');
  await expect(props).toContainText('テスト分類');
  await expect(props).toContainText('コンクリート');
  await page.screenshot({ path: `${SHOTS}/bim-props.png` });
  const cb = await tree.locator('input[type=checkbox]').first().evaluate((el) => {
    const r = (el as HTMLElement).getBoundingClientRect();
    return { w: r.width, h: r.height };
  });
  expect(cb.w, 'checkbox width').toBeGreaterThanOrEqual(24);
  expect(cb.h, 'checkbox height').toBeGreaterThanOrEqual(24);
  await page.getByTestId('ifc-isolate').click();
  const un = page.getByTestId('ifc-unisolate');
  await expect(un).toBeVisible();
  const box = await un.boundingBox();
  expect(box).toBeTruthy();
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.y + box!.height).toBeLessThanOrEqual(860);
  await un.click();
  const opts = await page.getByTestId('ifc-storey').locator('option').allTextContents();
  expect(opts.join()).toContain('1階');
  await page.getByTestId('ifc-storey').selectOption({ label: opts.find((o) => o.includes('2階'))! });
  await page.getByTestId('ifc-section').click();
  await expect(page.getByTestId('ifc-section-bar')).toBeVisible();
  await page.getByTestId('ifc-section-range').fill('0.4');
  await page.getByTestId('ifc-measure').click();
  await expect(page.getByTestId('ifc-distance')).toBeVisible();
  expect(p).toEqual([]);
});

test('ifczip（ZIP の中の IFC を開く）', async ({ page, baseURL }) => {
  const p = watch(page, baseURL!);
  await open(page, 'sample-ifc4.ifczip');
  await expect(page.getByTestId('ifc-viewer')).toHaveAttribute('data-elements', '6');
  expect(p).toEqual([]);
});

test('Revit 形式は IFC での書き出しを案内する', async ({ page, baseURL }) => {
  const p = watch(page, baseURL!);
  await page.goto('/');
  await page.getByTestId('file-input').setInputFiles(path.join(FX, 'sample.rvt'));
  await expect(page.locator('.state.error')).toContainText('IFCで書き出してください', { timeout: 30000 });
  expect(p).toEqual([]);
});

test('英語表示', async ({ page, baseURL }) => {
  const p = watch(page, baseURL!);
  await page.goto('/');
  await page.getByTestId('lang-en').click();
  await page.getByTestId('file-input').setInputFiles(path.join(FX, 'sample-ifc4.ifc'));
  await expect(page.locator('[data-testid=three-host][data-rendered=true]')).toBeVisible({ timeout: 60000 });
  await expect(page.getByTestId('ifc-section')).toHaveText('Section');
  await expect(page.getByTestId('ifc-summary')).toContainText('elements');
  await page.screenshot({ path: `${SHOTS}/bim-en.png` });
  expect(p).toEqual([]);
});
