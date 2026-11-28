import { test, expect, type Page, type Locator } from '@playwright/test';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';

/**
 * 公開サンプル（Chinook=SQLite、Sakila=MySQL、Pagila=PostgreSQL）での実ファイル確認。
 * ファイルは同梱していないため、REAL_SQL_DIR（既定 /workspace/lv-sql-samples）に無ければ飛ばします。
 */
const DIR = process.env.REAL_SQL_DIR ?? '/workspace/lv-sql-samples';
const SHOTS = process.env.SHOTS_DIR ?? path.resolve('../shots');
mkdirSync(SHOTS, { recursive: true });
test.use({ locale: 'ja-JP', viewport: { width: 1280, height: 860 } });
const cell = (g: Locator, r: number, c: number) => g.locator(`td[data-r="${r}"][data-ci="${c + 1}"]`);
const table = (page: Page, name: string) => page.getByTestId('sql-tables').getByRole('button', { name: new RegExp('^' + name + '\\b') });
const have = (f: string) => existsSync(path.join(DIR, f));

test('Chinook（SQLite のダンプ）：11 表・15,607 行', async ({ page }) => {
  test.skip(!have('chinook-sqlite.sql'));
  await page.goto('/'); await page.getByTestId('file-input').setInputFiles(path.join(DIR, 'chinook-sqlite.sql'));
  await expect(page.getByTestId('dump-summary')).toContainText('表 11 件・15,607 行', { timeout: 60_000 });
  await page.getByTestId('dump-tab-tables').click();
  await table(page, 'Track').click();
  await expect(page.getByTestId('sql-pager')).toContainText('1–500 / 3503');
  await page.getByTestId('sort-5').click(); await page.getByTestId('sort-5').click(); // Milliseconds の降順
  await page.screenshot({ path: `${SHOTS}/sql-real-chinook.png` });
});

test('Sakila（MySQL のダンプ）：16 表の全行・読めない部分の案内', async ({ page }) => {
  test.skip(!have('sakila.sql'));
  await page.goto('/'); await page.getByTestId('file-input').setInputFiles(path.join(DIR, 'sakila.sql'));
  await expect(page.getByTestId('dump-summary')).toContainText('MySQL / MariaDB 形式として読み込みました：表 20 件・46,273 行', { timeout: 60_000 });
  await expect(page.getByTestId('dump-problems')).toContainText('CREATE TRIGGER');
  await expect(page.getByTestId('dump-problems')).toContainText('関数・プロシージャ');
  await page.screenshot({ path: `${SHOTS}/sql-real-sakila-report.png` });
  await page.getByTestId('dump-tab-tables').click();
  await table(page, 'payment').click();
  await expect(page.getByTestId('sql-pager')).toContainText('1–500 / 16049');
  await page.getByTestId('sort-4').click(); await page.getByTestId('sort-4').click(); // amount の降順（数値順）
  await expect(cell(page.getByTestId('sql-grid'), 0, 4)).toHaveText('11.99');
  await page.screenshot({ path: `${SHOTS}/sql-real-sakila-tables.png` });
});

test('Pagila（PostgreSQL のダンプ・COPY）：122,209 行', async ({ page }) => {
  test.skip(!have('pagila.sql'));
  await page.goto('/'); await page.getByTestId('file-input').setInputFiles(path.join(DIR, 'pagila.sql'));
  await expect(page.getByTestId('dump-summary')).toContainText('PostgreSQL 形式として読み込みました：表', { timeout: 60_000 });
  await expect(page.getByTestId('dump-summary')).toContainText('122,209 行');
  await page.screenshot({ path: `${SHOTS}/sql-real-pagila-report.png` });
  await page.getByTestId('dump-tab-tables').click();
  await table(page, 'film').click();
  await expect(page.getByTestId('sql-pager')).toContainText('1–500 / 1000');
  await page.getByTestId('grid-q').fill('ACADEMY');
  await expect(page.getByTestId('grid-rowinfo')).toContainText('行 / 全 1,000 行');
  await page.screenshot({ path: `${SHOTS}/sql-real-pagila-tables.png` });
});
