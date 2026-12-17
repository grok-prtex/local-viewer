import { test, expect, type Page } from '@playwright/test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { deflateSync } from 'node:zlib';
import { randomBytes } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';

const NAV = path.resolve('tests/fixtures/nav');
const SHOTS = path.resolve('../shots/pr1-fix');

async function openArchiveImage(page: Page, file: string, name = 'img1.png') {
  await page.goto('/');
  await page.getByTestId('file-input').setInputFiles(file);
  await page.locator('li').filter({ has: page.locator('.att-name', { hasText: new RegExp('^' + name.replace('.', '\\.') + '$') }) })
    .first().getByRole('button', { name: '開く', exact: true }).click();
}
const pos = (page: Page) => page.getByTestId('img-pos');
const fname = (page: Page) => page.getByTestId('file-name');

test.describe('アーカイブ内の画像の前後移動', () => {
  for (const f of ['plain.7z', 'plain.tar']) {
    test(`${f}: ボタン・矢印キーで前後へ移動できる`, async ({ page }) => {
      await openArchiveImage(page, path.join(NAV, f));
      await expect(pos(page)).toHaveText('1 / 3');
      await expect(fname(page)).toHaveText('img1.png');
      await page.getByTestId('img-next').click();
      await expect(pos(page)).toHaveText('2 / 3');
      await expect(fname(page)).toHaveText('img2.jpg');
      await expect(page.getByTestId('img')).toBeVisible();
      await page.keyboard.press('ArrowRight');
      await expect(pos(page)).toHaveText('3 / 3');
      await expect(fname(page)).toHaveText('img10.gif');
      await expect(page.getByTestId('img-next')).toBeDisabled();
      await page.getByTestId('img-prev').click();
      await expect(pos(page)).toHaveText('2 / 3');
      await page.keyboard.press('ArrowLeft');
      await expect(pos(page)).toHaveText('1 / 3');
      await expect(fname(page)).toHaveText('img1.png');
      await expect(page.getByTestId('img-prev')).toBeDisabled();
      // 戻るで一覧へ
      await page.getByTestId('back').click();
      await expect(page.getByTestId('zip-list')).toBeVisible();
    });
  }

  for (const f of ['imgs.zip', 'imgs.7z', 'imgs.tar', 'imgs.tgz']) {
    test(`${f}: __MACOSX や ._ のメタデータは画像一覧に入らない`, async ({ page }) => {
      await openArchiveImage(page, path.join(NAV, f));
      // ZIP はもともと __MACOSX/ を一覧から外す。7z/tar には .DS_Store.png も入っている
      const total = f.endsWith('.zip') ? 3 : 4;
      await expect(pos(page)).toHaveText(`${total - 2} / ${total}`);
      await page.getByTestId('img-next').click();
      await expect(fname(page)).toHaveText('img2.jpg');
      await expect(pos(page)).toHaveText(`${total - 1} / ${total}`);
      await page.getByTestId('img-prev').click();
      await expect(fname(page)).toHaveText('img1.png');
      if (total === 4) {
        await page.getByTestId('img-prev').click();
        await expect(fname(page)).toHaveText('.DS_Store.png');
        await expect(pos(page)).toHaveText('1 / 4');
      } else await expect(page.getByTestId('img-prev')).toBeDisabled();
    });
  }
});

test.describe('壊れた画像でも前後移動できる', () => {
  for (const f of ['broken.zip', 'broken.7z', 'broken.tar']) {
    test(`${f}: エラーを表示しつつ前へ／次へで隣へ移れる`, async ({ page }) => {
      await openArchiveImage(page, path.join(NAV, f));
      await expect(pos(page)).toHaveText('1 / 3');
      await page.getByTestId('img-next').click();
      await expect(page.getByTestId('img-error')).toBeVisible();
      await expect(page.getByTestId('img-error')).toContainText('この画像を表示できませんでした');
      await expect(fname(page)).toHaveText('img2.png');
      await expect(pos(page)).toHaveText('2 / 3');
      await expect(page.getByTestId('img-next')).toBeEnabled();
      await page.getByTestId('img-next').click();
      await expect(pos(page)).toHaveText('3 / 3');
      await expect(fname(page)).toHaveText('img3.gif');
      await expect(page.getByTestId('img')).toBeVisible();
      // エラーの画像へ戻り、矢印キーで前へ
      await page.getByTestId('img-prev').click();
      await expect(page.getByTestId('img-error')).toBeVisible();
      await page.keyboard.press('ArrowLeft');
      await expect(pos(page)).toHaveText('1 / 3');
      await expect(page.getByTestId('img')).toBeVisible();
    });
  }
});

/** 読み込みに時間がかかるよう、圧縮しにくい大きな PNG を 3 枚入れた書庫を作ります */
function bigPng(w: number, h: number): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    let c = 0xffffffff; for (const b of td) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
    const crc = Buffer.alloc(4); crc.writeUInt32BE((c ^ 0xffffffff) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), randomBytes(w * 3)]);
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 1 })), chunk('IEND', Buffer.alloc(0))]);
}

let slow: Record<string, string> = {};
test.describe('読み込み中の操作の競合', () => {
  test.beforeAll(() => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'lv-nav-'));
    const png = bigPng(6000, 6000);
    for (const n of ['img1.png', 'img2.png', 'img3.png']) writeFileSync(path.join(dir, n), png);
    execFileSync('tar', ['cf', path.join(dir, 'slow.tar'), '-C', dir, 'img1.png', 'img2.png', 'img3.png']);
    execFileSync('7z', ['a', '-tzip', '-mx=0', path.join(dir, 'slow.zip'), path.join(dir, 'img1.png'), path.join(dir, 'img2.png'), path.join(dir, 'img3.png')], { stdio: 'ignore' });
    try { execFileSync('7z', ['a', '-t7z', '-mx=0', path.join(dir, 'slow.7z'), path.join(dir, 'img1.png'), path.join(dir, 'img2.png'), path.join(dir, 'img3.png')], { stdio: 'ignore' }); } catch { /* 7z が無い環境では tar を使う */ }
    slow = { zip: path.join(dir, 'slow.zip'), tar: path.join(dir, 'slow.tar'), '7z': path.join(dir, 'slow.7z') };
  });

  for (const kind of ['zip', '7z', 'tar']) {
    test(`${kind}: 「次へ」の読み込み中に「戻る」を押すと、一覧のまま`, async ({ page }) => {
      test.skip(kind === '7z' && !slow['7z'], '7z がありません');
      await openArchiveImage(page, slow[kind] ?? slow.tar);
      await expect(pos(page)).toHaveText('1 / 3', { timeout: 30000 });
      await expect(page.getByTestId('img')).toBeVisible({ timeout: 30000 });
      await page.getByTestId('img-next').click();
      await page.getByTestId('back').click();
      await expect(page.getByTestId('zip-list')).toBeVisible();
      await page.waitForTimeout(2500);
      await expect(page.getByTestId('zip-list')).toBeVisible();
      await expect(fname(page)).toHaveText(path.basename(slow[kind] ?? slow.tar));
    });
  }

  test('zip: 「次へ」の読み込み中に「閉じる／消去」を押すと、トップのまま', async ({ page }) => {
    await openArchiveImage(page, slow.zip);
    await expect(pos(page)).toHaveText('1 / 3', { timeout: 30000 });
    await page.getByTestId('img-next').click();
    await page.getByTestId('clear').click();
    await expect(page.getByTestId('drop-zone')).toBeVisible();
    await page.waitForTimeout(2500);
    await expect(page.getByTestId('drop-zone')).toBeVisible();
    await expect(page.getByTestId('img-pos')).toHaveCount(0);
  });

  test('zip: 「次へ」の読み込み中に別のファイルを開くと、そのファイルのまま', async ({ page }) => {
    await openArchiveImage(page, slow.zip);
    await expect(pos(page)).toHaveText('1 / 3', { timeout: 30000 });
    await page.getByTestId('img-next').click();
    await page.getByTestId('file-input').setInputFiles(path.resolve('tests/fixtures/media/sample.svg'));
    await expect(fname(page)).toHaveText('sample.svg');
    await page.waitForTimeout(2500);
    await expect(fname(page)).toHaveText('sample.svg');
  });

  test('zip: 「次へ」を連打しても、最後の操作だけが反映される', async ({ page }) => {
    await openArchiveImage(page, slow.zip);
    await expect(pos(page)).toHaveText('1 / 3', { timeout: 30000 });
    // 同じ画面のまま 3 回続けて押す（click の往復を待たずに、ボタンへ直接 click を送る）
    await page.getByTestId('img-next').evaluate((b) => { (b as HTMLButtonElement).click(); (b as HTMLButtonElement).click(); (b as HTMLButtonElement).click(); });
    await expect(pos(page)).toHaveText('2 / 3', { timeout: 30000 });
    await page.waitForTimeout(3000);
    await expect(pos(page)).toHaveText('2 / 3');
    await expect(fname(page)).toHaveText('img2.png');
  });

  test('zip: 「次へ」の直後に「前へ」を押すと、最後の操作（前へ）が残る', async ({ page }) => {
    await openArchiveImage(page, slow.zip);
    await expect(pos(page)).toHaveText('1 / 3', { timeout: 30000 });
    await page.getByTestId('img-next').click();
    await expect(pos(page)).toHaveText('2 / 3', { timeout: 30000 });
    await page.evaluate(() => { (document.querySelector('[data-testid=img-next]') as HTMLButtonElement).click(); (document.querySelector('[data-testid=img-prev]') as HTMLButtonElement).click(); });
    await page.waitForTimeout(3000);
    // 2 番目の画面から「次へ」（3 番目）と「前へ」（1 番目）を続けて押したので、最後の「前へ」の 1 番目が残る
    await expect(pos(page)).toHaveText('1 / 3');
    await expect(fname(page)).toHaveText('img1.png');
  });
});

test.describe('通常表示のスワイプと 2 本指操作', () => {
  test('2 本指の操作ではスワイプ移動しない。1 本指のスワイプでは移動する', async ({ browser }) => {
    const ctx = await browser.newContext({ hasTouch: true, viewport: { width: 420, height: 860 }, locale: 'ja-JP' });
    const page = await ctx.newPage();
    await openArchiveImage(page, path.join(NAV, 'plain.tar'));
    await expect(pos(page)).toHaveText('1 / 3');
    const b = (await page.getByTestId('img-host').boundingBox())!;
    const cy = b.y + b.height / 2;
    const cdp = await ctx.newCDPSession(page);
    // 2 本指を置き、片方を大きく横へ動かす
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: b.x + 300, y: cy, id: 1 }, { x: b.x + 340, y: cy + 40, id: 2 }] });
    for (let d = 20; d <= 160; d += 20) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: b.x + 300 - d, y: cy, id: 1 }, { x: b.x + 340 - d / 2, y: cy + 40, id: 2 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.waitForTimeout(500);
    await expect(pos(page)).toHaveText('1 / 3');
    // 1 本指で左へスワイプすると次へ
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: b.x + 300, y: cy, id: 1 }] });
    for (let d = 20; d <= 160; d += 20) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: b.x + 300 - d, y: cy, id: 1 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect(pos(page)).toHaveText('2 / 3');
    await ctx.close();
  });
});

test('スクリーンショット: 通常表示と拡大モード', async ({ page }) => {
  mkdirSync(SHOTS, { recursive: true });
  await openArchiveImage(page, path.join(NAV, 'plain.7z'));
  await expect(pos(page)).toHaveText('1 / 3');
  await page.getByTestId('img-next').click();
  await expect(pos(page)).toHaveText('2 / 3');
  await expect(page.getByTestId('img')).toBeVisible();
  await page.screenshot({ path: path.join(SHOTS, 'normal.png') });
  await page.getByTestId('img-zoom-on').click();
  await expect(page.getByTestId('img-dims')).toContainText('%');
  await page.screenshot({ path: path.join(SHOTS, 'zoom-mode.png') });
  await page.getByTestId('img-zoom-off').click();
  await openArchiveImage(page, path.join(NAV, 'broken.zip'));
  await page.getByTestId('img-next').click();
  await expect(page.getByTestId('img-error')).toBeVisible();
  await page.screenshot({ path: path.join(SHOTS, 'broken-image.png') });
});
