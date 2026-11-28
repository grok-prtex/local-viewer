import { test, expect, type Page, type Locator } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { applyPred, applyValues, filterBtn, openFilter, sortCol, valItem } from './helpers/grid';

/** 表形式の表示（CSV・TSV・SQLite・Parquet）：セル選択・コピー・全文表示・2^53 超の整数・0 件・数万行 */
const FX = path.resolve('tests/fixtures');
const SHOTS = process.env.SHOTS_DIR ?? path.resolve('../shots');
mkdirSync(SHOTS, { recursive: true });
test.use({ locale: 'ja-JP', viewport: { width: 1280, height: 860 }, permissions: ['clipboard-read', 'clipboard-write'] });

function watch(page: Page, base: string) {
  const out: string[] = [];
  page.on('request', (r) => { const u = new URL(r.url()); if (u.protocol !== 'data:' && u.protocol !== 'blob:' && u.origin !== new URL(base).origin) out.push('外部通信 ' + r.url()); });
  page.on('pageerror', (e) => out.push('pageerror ' + e.message));
  page.on('console', (m) => { if (/Content.Security.Policy|Refused to/i.test(m.text())) out.push(m.text()); });
  return out;
}
const open = async (page: Page, file: string) => { await page.goto('/'); await page.getByTestId('file-input').setInputFiles(path.join(FX, file)); };
const cell = (g: Locator, r: number, c: number) => g.locator(`td[data-r="${r}"][data-ci="${c + 1}"]`);
const clip = (page: Page) => page.evaluate(() => navigator.clipboard.readText());

test.describe('CSV：セル選択とコピー', () => {
  test('1 セル・全文・範囲・行・列・キー移動・TSV コピー', async ({ page, baseURL }) => {
    const p = watch(page, baseURL!);
    await open(page, 'table/long-values.csv');
    const g = page.getByTestId('sheet');
    await expect(cell(g, 0, 0)).toHaveText('id');
    // 省略：長い値は「…」で切れていて、全文は下に出る
    const c = cell(g, 1, 2);
    expect(await c.evaluate((e) => e.scrollWidth > e.clientWidth && getComputedStyle(e).textOverflow === 'ellipsis')).toBe(true);
    await c.click();
    await expect(page.getByTestId('grid-where')).toContainText('2 行目・C');
    await expect(page.getByTestId('grid-full')).toContainText('（末尾）');
    expect((await page.getByTestId('grid-full').innerText()).length).toBeGreaterThan(600);
    await expect(c).toHaveClass(/act/);
    await page.screenshot({ path: `${SHOTS}/table-csv-fulltext.png` });
    // 改行・引用符を含む値は、全文では改行のまま
    // 表の中では改行が「↵」で分かり、空白とは違って見える
    await expect(cell(g, 2, 2).locator('.nl')).toHaveCount(2);
    await expect(cell(g, 2, 2)).toContainText('1行目↵2行目↵');
    await expect(cell(g, 1, 2).locator('.nl')).toHaveCount(0);
    await cell(g, 2, 2).click();
    await page.screenshot({ path: `${SHOTS}/table-csv-newline.png` });
    expect(await page.getByTestId('grid-full').innerText()).toBe('1行目\n2行目\n"引用符"と,カンマ');
    // ドラッグで範囲
    const a = (await cell(g, 1, 0).boundingBox())!, b = (await cell(g, 3, 2).boundingBox())!;
    await page.mouse.move(a.x + 8, a.y + 8); await page.mouse.down();
    await page.mouse.move(b.x + 8, b.y + 8, { steps: 6 }); await page.mouse.up();
    await expect(page.getByTestId('grid-where')).toContainText('選択中：3 行 × 3 列');
    await expect(g.locator('td.sel')).toHaveCount(9);
    // Shift+クリックで広げる
    await cell(g, 0, 0).click();
    await cell(g, 1, 1).click({ modifiers: ['Shift'] });
    await expect(g.locator('td.sel')).toHaveCount(4);
    // Ctrl+C → TSV（Excel に貼れる。引用符・改行・タブを含む値は "…" で囲む）
    await cell(g, 2, 0).click();
    await cell(g, 3, 1).click({ modifiers: ['Shift'] });
    await page.keyboard.press('Control+c');
    expect(await clip(page)).toBe('2\tナット\n3\tワッシャ');
    await expect(page.getByTestId('grid-note')).toContainText('コピーしました（2 行 × 2 列）');
    await cell(g, 2, 2).click(); await cell(g, 2, 3).click({ modifiers: ['Shift'] });
    await page.keyboard.press('Control+c');
    expect(await clip(page)).toBe('"1行目\n2行目\n""引用符""と,カンマ"\tok');
    // 行番号・列見出し
    await g.locator('td.rn[data-r="1"]').click();
    await expect(page.getByTestId('grid-where')).toContainText('選択中：1 行 × 4 列');
    await page.keyboard.press('Control+c');
    expect((await clip(page)).startsWith('1\tボルトM6\t長い値のテスト')).toBe(true);
    await g.locator('th[data-c="3"] .ht').click();
    await expect(page.getByTestId('grid-where')).toContainText('選択中：4 行 × 1 列');
    await page.keyboard.press('Control+c');
    expect(await clip(page)).toBe('備考\n\nok\n');
    // 矢印キー・Shift+矢印・Ctrl+A・Esc
    await cell(g, 0, 0).click();
    await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowRight');
    await expect(page.getByTestId('grid-where')).toContainText('2 行目・B');
    await page.keyboard.press('Shift+ArrowDown');
    await expect(page.getByTestId('grid-where')).toContainText('選択中：2 行 × 1 列');
    await page.keyboard.press('Control+End');
    await expect(page.getByTestId('grid-where')).toContainText('4 行目・D');
    await page.keyboard.press('Control+a');
    await expect(g.locator('td.sel')).toHaveCount(16);
    await page.keyboard.press('Escape');
    await expect(g.locator('td.sel')).toHaveCount(0);
    await expect(page.getByTestId('grid-copy')).toBeDisabled();
    expect(p).toEqual([]);
  });

  test('数万行でも軽く、見出しと行番号は固定', async ({ page, baseURL }) => {
    const p = watch(page, baseURL!);
    const N = 60000;
    const csv = 'id,名称,数量\n' + Array.from({ length: N }, (_, i) => `${i + 1},部品${i + 1},${(i * 7) % 1000}`).join('\n');
    await page.goto('/');
    await page.getByTestId('file-input').setInputFiles({ name: 'big.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
    const g = page.getByTestId('sheet');
    await expect(cell(g, 0, 0)).toHaveText('id');
    expect(await g.locator('tbody tr').count()).toBeLessThan(80);
    const box = g.locator('.dgrid');
    await box.evaluate((e) => { e.scrollTop = e.scrollHeight; });
    await expect(cell(g, N, 1)).toHaveText(`部品${N}`);
    // 行番号の欄は桁数に合わせた幅で、折り返さず・切れない
    const rnl = g.locator(`td.rn[data-r="${N}"]`);
    await expect(rnl).toHaveText((N + 1).toLocaleString());
    expect(await rnl.evaluate((e) => e.scrollWidth <= e.clientWidth && e.getBoundingClientRect().height <= 29)).toBe(true);
    // 下のほうで桁が増える値（60001・部品60000）も、最初の列幅で切れない
    for (const c of [0, 1]) expect(await cell(g, N, c).evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
    const hb = (await g.locator('thead th').nth(1).boundingBox())!, bb = (await box.boundingBox())!;
    expect(Math.abs(hb.y - bb.y)).toBeLessThan(3); // スクロールしても見出しは上端
    expect(await g.locator('tbody tr').count()).toBeLessThan(80);
    // 1 行目（項目名）も見出しの下に固定され、スクロールしても消えない（長い CSV でも項目名が分かる）
    const f0 = (await cell(g, 0, 1).boundingBox())!;
    expect(Math.abs(f0.y - (hb.y + hb.height))).toBeLessThan(3);
    await expect(cell(g, 0, 1)).toHaveText('名称');
    await expect(cell(g, 0, 1)).toBeInViewport();
    // 固定をやめると、1 行目は通常の行としてスクロールで見えなくなる
    await page.getByTestId('freeze-first').uncheck();
    await expect(cell(g, 0, 1)).toHaveCount(0);
    await page.getByTestId('freeze-first').check();
    await expect(cell(g, 0, 1)).toHaveText('名称');
    // 行番号の列は横スクロールしても左端
    await box.evaluate((e) => { e.scrollLeft = 40; });
    const rn = (await g.locator('td.rn').first().boundingBox())!;
    expect(Math.abs(rn.x - bb.x)).toBeLessThan(3);
    await page.screenshot({ path: `${SHOTS}/table-csv-60k-bottom.png` });
    // 先頭から Ctrl+End、Ctrl+Home
    await box.evaluate((e) => { e.scrollTop = 0; });
    await cell(g, 0, 0).click();
    await page.keyboard.press('Control+End');
    await expect(page.getByTestId('grid-where')).toContainText(`${(N + 1).toLocaleString()} 行目・C`);
    await expect(cell(g, N, 2)).toBeInViewport();
    await page.keyboard.press('Control+Home');
    await expect(cell(g, 0, 0)).toBeInViewport();
    // 全選択コピー
    await page.keyboard.press('Control+a'); await page.keyboard.press('Control+c');
    const all = await clip(page);
    expect(all.split('\n').length).toBe(N + 1);
    expect(all.startsWith('id\t名称\t数量\n1\t部品1\t0\n')).toBe(true);
    expect(p).toEqual([]);
  });

  test('TSV と Parquet も同じ操作ができる', async ({ page, baseURL }) => {
    const p = watch(page, baseURL!);
    await open(page, 'newfmt/symbol.tsv');
    const g = page.getByTestId('sheet');
    await cell(g, 1, 1).click();
    await expect(page.getByTestId('grid-where')).toContainText('2 行目・B');
    await expect(page.getByTestId('grid-full')).toBeVisible();
    await open(page, 'newfmt/alltypes_plain.parquet');
    await expect(page.getByTestId('pq-meta')).toContainText('8 行');
    await cell(g, 3, 0).click();
    await expect(page.getByTestId('grid-where')).toContainText('4 行目・id');
    await page.keyboard.press('Shift+ArrowDown');
    await page.keyboard.press('Control+c');
    expect(await clip(page)).toBe('7\n2');
    await page.screenshot({ path: `${SHOTS}/table-parquet.png` });
    expect(p).toEqual([]);
  });
});

test.describe('SQLite', () => {
  test('2^53 を超える整数を丸めずに表示・コピー', async ({ page, baseURL }) => {
    const p = watch(page, baseURL!);
    await open(page, 'table/bigint.sqlite');
    await page.getByTestId('sql-tables').getByRole('button', { name: /ints/ }).click();
    const g = page.getByTestId('sql-grid');
    await expect(cell(g, 2, 1)).toHaveText('9007199254740993'); // …992 にならない
    const want = ['9007199254740991', '9007199254740992', '9007199254740993', '9007199254740994', '9223372036854775807', '-9223372036854775808', '-9007199254740993', '42'];
    for (const [i, v] of want.entries()) await expect(cell(g, i, 1)).toHaveText(v);
    await expect(cell(g, 2, 2)).toHaveText('3.5'); // REAL はそのまま
    await expect(cell(g, 0, 3)).toHaveText('NULL');
    await expect(cell(g, 0, 3)).toHaveClass(/nul/);
    await cell(g, 2, 1).click(); await cell(g, 5, 1).click({ modifiers: ['Shift'] });
    await page.keyboard.press('Control+c');
    expect(await clip(page)).toBe('9007199254740993\n9007199254740994\n9223372036854775807\n-9223372036854775808');
    // 自分で書いた SQL の結果も、リテラルを丸めない
    await page.getByTestId('sql-input').fill('SELECT 9007199254740993 AS big, 9007199254740993 + 2 AS big2, 1.5 AS r');
    await page.getByTestId('sql-run').click();
    await expect(cell(g, 0, 0)).toHaveText('9007199254740993');
    await expect(cell(g, 0, 1)).toHaveText('9007199254740995');
    await expect(cell(g, 0, 2)).toHaveText('1.5');
    await page.getByTestId('sql-input').fill('SELECT v FROM ints WHERE v = 9007199254740993');
    await page.getByTestId('sql-run').click();
    await expect(g.locator('tbody td[data-r]')).toHaveCount(1 * 2); // 行番号＋値（…992 に丸まると 2 行になる）
    expect(p).toEqual([]);
  });

  test('結果が 0 件でも列名と「0 件です」を表示', async ({ page, baseURL }) => {
    const p = watch(page, baseURL!);
    await open(page, 'table/bigint.sqlite');
    const g = page.getByTestId('sql-grid');
    // 最初に開くのは空のテーブル（empty_t）
    await expect(g.locator('thead th')).toHaveCount(3);
    await expect(g.locator('thead')).toContainText('name');
    await expect(page.getByTestId('grid-empty')).toHaveText('0 件です');
    await page.screenshot({ path: `${SHOTS}/table-sqlite-empty-table.png` });
    // 検索結果が 0 件
    await page.getByTestId('sql-input').fill('SELECT label, v FROM ints WHERE v > 9223372036854775806 AND v < 0');
    await page.getByTestId('sql-run').click();
    await expect(g.locator('thead th')).toHaveCount(3);
    await expect(g.locator('thead')).toContainText('label');
    await expect(g.locator('thead')).toContainText('v');
    await expect(page.getByTestId('grid-empty')).toHaveText('0 件です');
    await expect(g.locator('tbody td[data-r]')).toHaveCount(0);
    await page.screenshot({ path: `${SHOTS}/table-sqlite-zero-results.png` });
    // 続けて結果のある SQL を実行すると表に戻る
    await page.getByTestId('sql-input').fill('SELECT label FROM ints WHERE v = 42');
    await page.getByTestId('sql-run').click();
    await expect(cell(g, 0, 0)).toHaveText('小さい値');
    await expect(page.getByTestId('grid-empty')).toHaveCount(0);
    expect(p).toEqual([]);
  });
});

const col = (g: Locator, c: number, from: number, n: number) => Promise.all(Array.from({ length: n }, (_, i) => cell(g, from + i, c).innerText()));

test.describe('並べ替え・絞り込み・検索', () => {
  test('CSV：数値は数値順（BigInt も正確）・3 段階・絞り込み・検索で前後へ・解除', async ({ page, baseURL }) => {
    const p = watch(page, baseURL!);
    await open(page, 'table/sortable.csv');
    const g = page.getByTestId('sheet');
    await expect(cell(g, 1, 1)).toHaveText('ボルト');
    // 数量：文字順なら 1,10,100,2,25 だが、数値順で 1,2,10,25,100。空欄は最後
    await sortCol(page, 2, 'asc');
    expect(await col(g, 2, 1, 6)).toEqual(['1', '2', '10', '25', '100', '']);
    await expect(filterBtn(page, 2)).toHaveAttribute('data-sort', 'asc');
    await sortCol(page, 2, 'desc');
    expect(await col(g, 2, 1, 6)).toEqual(['100', '25', '10', '2', '1', '']); // 降順でも空欄は最後
    // 見出しの行（1 行目の項目名）は並べ替えに混ざらず、先頭に固定されたまま
    await expect(cell(g, 0, 1)).toHaveText('品名');
    await page.screenshot({ path: `${SHOTS}/grid-sort-csv.png` });
    await sortCol(page, 2, 'none'); // 並べ替えを解除して元の順
    expect(await col(g, 2, 1, 6)).toEqual(['10', '2', '100', '1', '', '25']);
    await expect(filterBtn(page, 2)).toHaveAttribute('data-sort', 'none');
    // 2^53 を超える整数：…992 と …993 を区別して並べる
    await sortCol(page, 3, 'asc');
    expect(await col(g, 3, 1, 6)).toEqual(['-9007199254740993', '9007199254740991', '9007199254740992', '9007199254740993', '9007199254740994', '9007199254740995']);
    await sortCol(page, 3, 'desc');
    expect((await col(g, 3, 1, 2))).toEqual(['9007199254740995', '9007199254740994']);
    // 列ごとの絞り込み（数値フィルター）
    await applyPred(page, 2, 'gte', '10');
    await expect(page.getByTestId('grid-rowinfo')).toContainText('6 件中 3 件を表示');
    expect(await col(g, 2, 1, 3)).toEqual(['100', '10', '25']); // 「大きい数」の降順のまま
    await applyPred(page, 3, 'gt', '9007199254740993');
    await expect(page.getByTestId('grid-rowinfo')).toContainText('6 件中 1 件を表示');
    await expect(cell(g, 1, 3)).toHaveText('9007199254740994');
    await page.screenshot({ path: `${SHOTS}/grid-filter-csv.png` });
    await page.getByTestId('grid-reset').click();
    await expect(cell(g, 1, 1)).toHaveText('ボルト');
    await expect(filterBtn(page, 3)).toHaveAttribute('data-sort', 'none');
    // 検索：「ボルト」に一致するセルを強調し、前後へ移動（Bolt は大文字小文字を区別せず一致しない＝別語）
    await page.getByTestId('grid-q').fill('ボルト');
    await expect(page.getByTestId('grid-hits')).toHaveText('1 / 2 件');
    await expect(g.locator('td.hit, td.hitc')).toHaveCount(2);
    await expect(cell(g, 1, 1)).toHaveClass(/hitc/);
    await page.screenshot({ path: `${SHOTS}/grid-search-hit-csv.png` });
    await page.getByTestId('grid-next').click();
    await expect(page.getByTestId('grid-hits')).toHaveText('2 / 2 件');
    await expect(cell(g, 3, 4)).toHaveClass(/hitc/);
    await page.getByTestId('grid-next').click(); // 最後の次は最初へ
    await expect(page.getByTestId('grid-hits')).toHaveText('1 / 2 件');
    await page.getByTestId('grid-prev').click();
    await expect(page.getByTestId('grid-hits')).toHaveText('2 / 2 件');
    await page.getByTestId('grid-q').fill('bolt');
    await expect(page.getByTestId('grid-hits')).toHaveText('1 / 1 件'); // 英字は大文字小文字を区別しない
    await page.getByTestId('grid-q').fill('ないことば');
    await expect(page.getByTestId('grid-hits')).toHaveText('見つかりません');
    await page.screenshot({ path: `${SHOTS}/grid-search-csv.png` });
    expect(p).toEqual([]);
  });

  test('SQLite：1,200 行を 3 ページに分けても、並べ替え・絞り込み・検索は全体が対象（SQL 側）', async ({ page, baseURL }) => {
    const p = watch(page, baseURL!);
    await open(page, 'table/sortable.sqlite');
    const g = page.getByTestId('sql-grid');
    await expect(cell(g, 0, 0)).toHaveText('1');
    const info = page.getByTestId('sql-pager');
    await expect(info).toContainText('1–500 / 1200');
    // 数量の降順：1 ページ目の先頭は全体の最大（999）。見えているページだけの並べ替えなら 999 にはならない
    await sortCol(page, 2, 'asc'); // 昇順：全体の最小（0）は 1000 行目にある
    await expect(cell(g, 0, 2)).toHaveText('0');
    await expect(cell(g, 0, 0)).toHaveText('1000');
    await sortCol(page, 2, 'desc'); // 降順
    await expect(cell(g, 0, 2)).toHaveText('999');
    await expect(cell(g, 0, 0)).toHaveText('27');
    await expect(cell(g, 1, 0)).toHaveText('1027'); // 同じ値は rowid 順
    // 2 ページ目へ行っても続きの順（重複も欠落もない）
    const first = await col(g, 2, 0, 5);
    await page.getByRole('button', { name: '次へ' }).click();
    await expect(info).toContainText('501–1000 / 1200');
    await expect.poll(async () => Number(await cell(g, 0, 2).innerText())).toBeLessThanOrEqual(998); // 1 ページ目の続き（大きい順）
    await expect.poll(async () => (await col(g, 2, 0, 5)).join()).not.toBe(first.join());
    await page.getByRole('button', { name: '前へ' }).click();
    await expect.poll(async () => (await col(g, 2, 0, 5)).join()).toBe(first.join());
    // 大きい整数：昇順の先頭は最小、降順の先頭は最大（丸めず比較）
    await sortCol(page, 3, 'asc');
    await expect(cell(g, 0, 3)).toHaveText('9007199254740900');
    await sortCol(page, 3, 'desc');
    await expect(cell(g, 0, 3)).toHaveText('9007199254741199');
    await sortCol(page, 3, 'none');
    await expect(cell(g, 0, 0)).toHaveText('1'); // 解除で元の順
    // 絞り込み：全体から探し、件数は全体の数で出る。「%」は記号として探す
    await applyPred(page, 1, 'contains', '%');
    await expect(page.getByTestId('grid-rowinfo')).toContainText('1,200 件中 12 件を表示');
    await expect(cell(g, 0, 1)).toHaveText('M6%ボルト100');
    await openFilter(page, 1);
    await page.getByTestId('af-clear').click();
    await applyPred(page, 3, 'gte', '9007199254741190');
    await expect(page.getByTestId('grid-rowinfo')).toContainText('1,200 件中');
    await applyPred(page, 2, 'gt', '990');
    await page.screenshot({ path: `${SHOTS}/grid-filter-sqlite.png` });
    await page.getByTestId('grid-reset').click();
    // 全体検索（別のページにしかない語でも見つかる）
    await page.getByTestId('grid-q').fill('部品-1190');
    await expect(page.getByTestId('grid-rowinfo')).toContainText('1,200 件中 1 件を表示');
    await expect(cell(g, 0, 1)).toHaveText('部品-1190');
    await expect(page.getByTestId('grid-hits')).toContainText('このページに');
    await page.screenshot({ path: `${SHOTS}/grid-search-sqlite.png` });
    await page.getByTestId('grid-q').fill('');
    await expect(info).toContainText('1–500 / 1200');
    expect(p).toEqual([]);
  });

  test('Parquet：対象がページ内であることを表示する', async ({ page, baseURL }) => {
    await open(page, 'newfmt/alltypes_plain.parquet');
    const g = page.getByTestId('sheet');
    await expect(page.getByTestId('grid-rowinfo')).toContainText('このページ（8 行）の中だけ');
    await sortCol(page, 0, 'asc');
    expect(await col(g, 0, 0, 8)).toEqual(['0', '1', '2', '3', '4', '5', '6', '7']);
    await page.screenshot({ path: `${SHOTS}/grid-parquet-scope.png` });
  });

  test('CSV：値一覧のチェックと Esc、数値フィルターの画面', async ({ page, baseURL }) => {
    const p = watch(page, baseURL!);
    await open(page, 'table/sortable.csv');
    const g = page.getByTestId('sheet');
    await openFilter(page, 1);
    await expect(page.getByTestId('af-menu')).toContainText('(すべて選択)');
    await expect(valItem(page, 'ボルト')).toBeChecked();
    await valItem(page, 'ナット').uncheck();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('af-menu')).toHaveCount(0);
    await expect(cell(g, 2, 1)).toHaveText('ナット'); // キャンセルしたので残る
    await openFilter(page, 2);
    await expect(page.getByTestId('af-menu')).toContainText('(空白セル)');
    await page.keyboard.press('Escape');
    await applyValues(page, 1, { only: ['ボルト', 'ワッシャ'] });
    await expect(page.getByTestId('grid-rowinfo')).toContainText('6 件中 2 件を表示');
    expect(await col(g, 1, 1, 2)).toEqual(['ボルト', 'ワッシャ']);
    await expect(filterBtn(page, 1)).toHaveAttribute('data-filtered', '1');
    await page.getByTestId('grid-reset').click();
    await applyPred(page, 2, 'between', '10', '25');
    await expect(page.getByTestId('grid-rowinfo')).toContainText('6 件中 2 件を表示');
    expect(await col(g, 2, 1, 2)).toEqual(['10', '25']);
    await openFilter(page, 2);
    await expect(page.getByTestId('af-custom')).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByTestId('af-op')).toHaveValue('between');
    await page.screenshot({ path: `${SHOTS}/grid-autofilter-csv.png` });
    await page.keyboard.press('Escape');
    expect(p).toEqual([]);
  });
});
