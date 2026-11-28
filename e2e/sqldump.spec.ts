import { test, expect, type Page, type Locator } from '@playwright/test';
import { mkdirSync, writeFileSync, createWriteStream } from 'node:fs';
import path from 'node:path';

/** .sql（SQL ダンプ）：ソース表示、メモリ上の SQLite への取り込み、方言の読み替え、読めない文の案内、巨大ファイル */
const FX = path.resolve('tests/fixtures/sql');
const SHOTS = process.env.SHOTS_DIR ?? path.resolve('../shots');
mkdirSync(SHOTS, { recursive: true });
test.use({ locale: 'ja-JP', viewport: { width: 1280, height: 860 } });

function watch(page: Page, base: string) {
  const out: string[] = [];
  page.on('request', (r) => { const u = new URL(r.url()); if (u.protocol !== 'data:' && u.protocol !== 'blob:' && u.origin !== new URL(base).origin) out.push('外部通信 ' + r.url()); });
  page.on('pageerror', (e) => out.push('pageerror ' + e.message));
  page.on('console', (m) => { if (/Content.Security.Policy|Refused to/i.test(m.text())) out.push(m.text()); });
  return out;
}
const open = async (page: Page, file: string) => { await page.goto('/'); await page.getByTestId('file-input').setInputFiles(file.startsWith('/') ? file : path.join(FX, file)); };
const cell = (g: Locator, r: number, c: number) => g.locator(`td[data-r="${r}"][data-ci="${c + 1}"]`);
const table = (page: Page, name: string) => page.getByTestId('sql-tables').getByRole('button', { name: new RegExp('^' + name) });

test('SQLite のダンプ：まずソースを色付きで表示し、テーブルタブで表として見られる', async ({ page, baseURL }) => {
  const p = watch(page, baseURL!);
  await open(page, 'sqlite-dump.sql');
  // 1) 最初は SQL としてのソース（構文ハイライトつき）
  await expect(page.getByTestId('dump-tab-src')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('code')).toContainText('CREATE TABLE customers');
  expect(await page.getByTestId('code').locator('.hljs-keyword').count()).toBeGreaterThan(5);
  await page.screenshot({ path: `${SHOTS}/sql-source-sqlite.png` });
  // 2) 取り込み結果の案内：表 3 件（ビュー含む）・6 行、読めなかった文なし
  await expect(page.getByTestId('dump-summary')).toContainText('SQLite 形式として読み込みました：表 3 件・6 行');
  await expect(page.getByTestId('dump-problems')).toHaveCount(0);
  await page.getByTestId('dump-tab-tables').click();
  await table(page, 'customers').click();
  const g = page.getByTestId('sql-grid');
  await expect(cell(g, 1, 1)).toHaveText('Suzuki; Hanako');
  await expect(cell(g, 1, 3)).toHaveText('9007199254740993'); // 丸めない
  await expect(cell(g, 2, 1)).toHaveText("O'Brien");
  await expect(cell(g, 3, 3)).toHaveText('NULL');
  await table(page, 'orders').click();
  await expect(cell(g, 0, 3).locator('.nl')).toHaveCount(1); // セル内の改行は ↵ で分かる
  // トリガーはダンプの途中の ; で切れず、1 つの文として読まれて動く（orders に INSERT すると points が増える）
  await page.getByTestId('sql-input').fill('SELECT COUNT(*) AS n FROM sqlite_master WHERE type = \'trigger\'');
  await page.getByTestId('sql-run').click();
  await expect(cell(g, 0, 0)).toHaveText('1');
  await page.screenshot({ path: `${SHOTS}/sql-tables-sqlite.png` });
  expect(p).toEqual([]);
});

test('MySQL のダンプ：エスケープ・型・ビューを読み、読めない文は理由つきで案内', async ({ page, baseURL }) => {
  const p = watch(page, baseURL!);
  await open(page, 'mysql-dump.sql');
  await expect(page.getByTestId('dump-summary')).toContainText('MySQL / MariaDB 形式として読み込みました：表 2 件・5 行');
  await expect(page.getByTestId('dump-report')).toContainText('列名と大まかな型だけで作りました');
  const pr = page.getByTestId('dump-problems');
  await expect(pr).toContainText('関数・プロシージャ・型など'); // PROCEDURE は SQLite にない
  await expect(pr).toContainText('表のデータには影響しません');
  await page.screenshot({ path: `${SHOTS}/sql-report-mysql.png` });
  await page.getByTestId('dump-tab-tables').click();
  await table(page, 'items').click();
  const g = page.getByTestId('sql-grid');
  await expect(cell(g, 1, 1)).toHaveText("O'Brien's tool"); // \' を戻す
  await expect(cell(g, 2, 1)).toContainText('改行'); await expect(cell(g, 2, 1).locator('.nl')).toHaveCount(1);
  await expect(cell(g, 2, 1)).toContainText('\\パス'); // \\ は 1 文字の \
  await expect(cell(g, 3, 1)).toHaveText('NULL');
  // 価格は数値として並ぶ（文字なら 1200 が 3 より前）
  await page.getByTestId('sort-2').click(); // price 昇順
  await expect(cell(g, 0, 2)).toHaveText('0');
  await page.getByTestId('sort-2').click();
  await expect(cell(g, 0, 2)).toHaveText('1200');
  await expect(table(page, 'cheap')).toBeVisible(); // /*!50001 … */ の中のビュー
  await page.screenshot({ path: `${SHOTS}/sql-tables-mysql.png` });
  expect(p).toEqual([]);
});

test('PostgreSQL のダンプ：COPY を取り込み、public. や ::型 を含む定義や関数は理由つきで案内', async ({ page, baseURL }) => {
  const p = watch(page, baseURL!);
  await open(page, 'postgres-dump.sql');
  await expect(page.getByTestId('dump-summary')).toContainText('PostgreSQL 形式として読み込みました：表 1 件・3 行');
  await expect(page.getByTestId('dump-problems')).toContainText('関数・プロシージャ・型など');
  await expect(page.getByTestId('dump-report')).toContainText('表の中身に影響しないもの：2 件');
  await page.getByTestId('dump-tab-tables').click();
  const g = page.getByTestId('sql-grid');
  await expect(cell(g, 1, 1)).toHaveText('ACE\tGOLDFINGER');
  await expect(cell(g, 1, 2)).toHaveText('NULL');
  await expect(cell(g, 0, 2)).toHaveText('{trailers,"behind the scenes"}');
  // 1, 2, 10（文字の順なら 1, 10, 2）
  await page.getByTestId('sort-0').click(); await page.getByTestId('sort-0').click();
  await expect(cell(g, 0, 0)).toHaveText('10');
  await page.screenshot({ path: `${SHOTS}/sql-tables-postgres.png` });
  expect(p).toEqual([]);
});

test('巨大なダンプ（約 62 MB・60 万行）でも画面は固まらず、全行を取り込む', async ({ page, baseURL }, info) => {
  test.setTimeout(240_000);
  const p = watch(page, baseURL!);
  const big = info.outputPath('big.sql');
  await new Promise<void>((res) => {
    const w = createWriteStream(big);
    w.write('-- MySQL dump\nCREATE TABLE `big` (`id` int(11) NOT NULL AUTO_INCREMENT, `v` varchar(100), `n` bigint, PRIMARY KEY (`id`)) ENGINE=InnoDB;\n/*!40000 ALTER TABLE `big` DISABLE KEYS */;\n');
    const ROWS = 600_000, PER = 500;
    for (let i = 0; i < ROWS; i += PER) {
      const t: string[] = [];
      for (let k = i; k < i + PER; k++) t.push(`(${k + 1},'item-${k}\\'s ${'x'.repeat(60)}',${9007199254740000n + BigInt(k % 2000)})`);
      w.write(`INSERT INTO \`big\` VALUES ${t.join(',')};\n`);
    }
    w.end(res);
  });
  await page.goto('/');
  // 取り込み中に、メイン（画面）側が長く止まらないかを測る（50 ms を超える処理＝long task の最大値）
  await page.evaluate(() => { (window as any).__lt = 0; new PerformanceObserver((l) => l.getEntries().forEach((e) => ((window as any).__lt = Math.max((window as any).__lt, e.duration)))).observe({ type: 'longtask', buffered: true }); });
  await page.getByTestId('file-input').setInputFiles(big);
  await expect(page.getByTestId('dump-summary')).toContainText('表 1 件・600,000 行', { timeout: 180_000 });
  const gap = await page.evaluate(() => (window as any).__lt as number);
  console.log('画面側の最大の止まり（ms）', Math.round(gap));
  expect(gap).toBeLessThan(700);
  await page.getByTestId('dump-tab-tables').click();
  await expect(page.getByTestId('sql-pager')).toContainText('1–500 / 600000');
  const g = page.getByTestId('sql-grid');
  // 全体を SQL 側で並べ替え：大きい数の降順
  await page.getByTestId('sort-2').click(); await page.getByTestId('sort-2').click();
  await expect(cell(g, 0, 2)).toHaveText('9007199254741999');
  await page.screenshot({ path: `${SHOTS}/sql-huge-tables.png` });
  expect(p).toEqual([]);
  writeFileSync(info.outputPath('gap.txt'), String(gap));
});
