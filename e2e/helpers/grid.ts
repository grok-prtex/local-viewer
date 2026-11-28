import { expect, type Page } from '@playwright/test';

export const filterBtn = (page: Page, c: number) => page.getByTestId(`filter-btn-${c}`);

export async function openFilter(page: Page, c: number) {
  await filterBtn(page, c).click();
  const menu = page.getByTestId('af-menu');
  await expect(menu).toBeVisible();
  await expect(menu.getByText('読み込み中')).toHaveCount(0);
}

/** 列見出しの ▼ から並べ替える（Excel 風。dir が none ならその列の並べ替えを解除） */
export async function sortCol(page: Page, c: number, dir: 'asc' | 'desc' | 'none') {
  await openFilter(page, c);
  await page.getByTestId(dir === 'asc' ? 'af-sort-asc' : dir === 'desc' ? 'af-sort-desc' : 'af-sort-clear').click();
  await expect(page.getByTestId('af-menu')).toHaveCount(0);
}

export async function applyPred(page: Page, c: number, op: string, a: string, b?: string) {
  await openFilter(page, c);
  const custom = page.getByTestId('af-custom');
  if ((await custom.getAttribute('aria-expanded')) !== 'true') await custom.click();
  await page.getByTestId('af-op').selectOption(op);
  await page.getByTestId('af-arg').fill(a);
  if (b != null) await page.getByTestId('af-arg2').fill(b);
  await page.getByTestId('af-ok').click();
  await expect(page.getByTestId('af-menu')).toHaveCount(0);
}

export const valItem = (page: Page, value: string) => page.locator('.af-item[data-val=' + JSON.stringify(value) + '] input');
export const blankItem = (page: Page) => page.locator('.af-item[data-blank="1"] input');

export async function applyValues(page: Page, c: number, opts: { uncheck?: string[]; uncheckBlank?: boolean; only?: string[] }) {
  await openFilter(page, c);
  if (opts.only) {
    if (await page.getByTestId('af-all').isChecked()) await page.getByTestId('af-all').click();
    else {
      await page.getByTestId('af-all').click();
      await page.getByTestId('af-all').click();
    }
    for (const v of opts.only) await valItem(page, v).check();
  } else {
    for (const v of opts.uncheck ?? []) await valItem(page, v).uncheck();
    if (opts.uncheckBlank) await blankItem(page).uncheck();
  }
  await page.getByTestId('af-ok').click();
  await expect(page.getByTestId('af-menu')).toHaveCount(0);
}
