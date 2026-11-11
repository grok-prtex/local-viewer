import { describe, it, expect } from 'vitest';
import {
  aiKind, psdVersion, psdHeader, toLayerTree, to8bit, hasCompositeImage,
  initialVisibility, visibilityChanged, ancestorHidden, countLayers,
  treeToggleTooHeavy, needsColorNote, canvasBlend, PSD_MAX_PIXELS,
  previewPlan, defaultPreviewBudget, downscaleRgba, estimateTreeBytes,
} from './adobe';
import { initializeCanvas, readPsd, getLayerImageData } from 'ag-psd';
import { makeLargePsd } from '../tests/helpers/makeLargePsd';

const enc = (s: string) => new TextEncoder().encode(s);
const u8 = (...n: number[]) => new Uint8Array(n);

describe('aiKind', () => {
  it('先頭 %PDF-1.6 → pdf', () => {
    expect(aiKind(enc('%PDF-1.6\n%âãÏÓ'))).toBe('pdf');
  });
  it('先頭に 30 バイトのバイナリ後 %PDF- → pdf', () => {
    const h = new Uint8Array(80);
    h.set(enc('%PDF-1.5'), 30);
    expect(aiKind(h)).toBe('pdf');
  });
  it('%!PS-Adobe-3.0 → ps', () => {
    expect(aiKind(enc('%!PS-Adobe-3.0\n%%Creator: Adobe Illustrator'))).toBe('ps');
  });
  it('%PDF- が 1100 バイト目 → unknown（先頭 1024 だけ見る）', () => {
    const h = new Uint8Array(1200);
    h.set(enc('%PDF-1.4'), 1100);
    expect(aiKind(h)).toBe('unknown');
  });
});

describe('psdVersion / psdHeader', () => {
  const hdr = (ver: number) => {
    const h = new Uint8Array(26);
    h.set([0x38, 0x42, 0x50, 0x53, 0, ver]); // 8BPS + version
    h[14] = 0; h[15] = 0; h[16] = 0x01; h[17] = 0x2c; // height 300
    h[18] = 0; h[19] = 0; h[20] = 0x01; h[21] = 0x90; // width 400
    h[22] = 0; h[23] = 8; // 8 bit
    h[24] = 0; h[25] = 3; // RGB
    return h;
  };
  it('8BPS 00 01 → 1', () => { expect(psdVersion(u8(0x38, 0x42, 0x50, 0x53, 0, 1))).toBe(1); });
  it('8BPS 00 02 → 2', () => { expect(psdVersion(u8(0x38, 0x42, 0x50, 0x53, 0, 2))).toBe(2); });
  it('8BPS 00 03 → null', () => { expect(psdVersion(u8(0x38, 0x42, 0x50, 0x53, 0, 3))).toBe(null); });
  it('ヘッダーから幅・高さを読む', () => {
    expect(psdHeader(hdr(1))).toEqual({ width: 400, height: 300, depth: 8, colorMode: 3 });
    expect(psdHeader(hdr(2))?.width).toBe(400);
  });
});

describe('toLayerTree', () => {
  it('グループ入れ子と hidden を反映する', () => {
    const tree = toLayerTree({
      children: [
        { name: '背景' },
        {
          name: 'グループ',
          children: [
            { name: '隠した子', hidden: true },
            { name: '文字', text: { text: 'A' } },
          ],
        },
        { name: '調整', adjustment: { type: 'brightness' } },
        { name: 'スマート', placedLayer: { id: 'x' } },
      ],
    });
    expect(tree.map((n) => n.name)).toEqual(['背景', 'グループ', '調整', 'スマート']);
    expect(tree[0].kind).toBe('raster');
    expect(tree[1].kind).toBe('group');
    expect(tree[1].children.map((c) => [c.name, c.hidden, c.id, c.kind])).toEqual([
      ['隠した子', true, '1/0', 'raster'],
      ['文字', false, '1/1', 'text'],
    ]);
    expect(tree[2].kind).toBe('adjustment');
    expect(tree[3].kind).toBe('smart');
    expect(countLayers(tree)).toBe(6);
    const vis = initialVisibility(tree);
    expect(vis['1/0']).toBe(false);
    expect(vis['1/1']).toBe(true);
    expect(visibilityChanged(tree, vis)).toBe(false);
    expect(visibilityChanged(tree, { ...vis, '0': false })).toBe(true);
    expect(ancestorHidden('1/0', { '1': false, '1/0': true })).toBe(true);
    expect(ancestorHidden('1/0', { '1': true, '1/0': true })).toBe(false);
  });
});

describe('to8bit', () => {
  it('Uint16Array は上位 8bit', () => {
    expect([...to8bit(new Uint16Array([0, 0x7fff, 0xffff]))]).toEqual([0, 127, 255]);
  });
  it('Float32Array は 0–1 を 0–255 に（範囲外は切り詰め）', () => {
    expect([...to8bit(new Float32Array([-0.2, 0, 0.5, 1, 1.5]))]).toEqual([0, 0, 128, 255, 255]);
  });
  it('8bit はそのまま', () => {
    const a = new Uint8ClampedArray([1, 2, 3, 4]);
    expect(to8bit(a)).toBe(a);
    expect([...to8bit(new Uint8Array([9, 8]))]).toEqual([9, 8]);
  });
});

describe('hasCompositeImage / 上限', () => {
  const rgba = (a: number) => ({ data: new Uint8ClampedArray([0, 0, 0, a]) });
  it('versionInfo.hasRealMergedData === false は統合画像なし', () => {
    expect(hasCompositeImage({ imageData: rgba(255), imageResources: { versionInfo: { hasRealMergedData: false } } })).toBe(false);
  });
  it('hasRealMergedData === true なら採用', () => {
    expect(hasCompositeImage({ imageData: rgba(0), imageResources: { versionInfo: { hasRealMergedData: true } } })).toBe(true);
  });
  it('情報がなく全面透明かつレイヤーありなら統合画像なし', () => {
    expect(hasCompositeImage({ imageData: rgba(0), children: [{}] })).toBe(false);
    expect(hasCompositeImage({ imageData: rgba(200), children: [{}] })).toBe(true);
  });
  it('imageData が無ければ false', () => {
    expect(hasCompositeImage({})).toBe(false);
  });
  it('ピクセル上限とレイヤーメモリ上限', () => {
    expect(16384 * 16384).toBe(PSD_MAX_PIXELS);
    const node = (id: string, kind: 'group' | 'raster', l: number, t: number, r: number, b: number, children: never[] = []) =>
      ({ id, name: id, kind, hidden: false, opacity: 1, blendMode: 'normal', left: l, top: t, right: r, bottom: b, children });
    // 元解像度では重いが、プレビューに縮小すればデスクトップ予算に収まる
    const huge8 = Array.from({ length: 8 }, (_, i) => node(String(i), 'raster', 0, 0, 16384, 16384));
    expect(estimateTreeBytes(16384, 16384, huge8)).toBeGreaterThan(1.5 * 1024 * 1024 * 1024);
    expect(treeToggleTooHeavy(16384, 16384, huge8)).toBe(false);
    expect(treeToggleTooHeavy(100, 100, [node('0', 'raster', 0, 0, 100, 100)])).toBe(false);
    // 4000x3000 の 300 枚でも、各レイヤーが小さければ切り替えできる（レイヤー数では止めない）
    expect(treeToggleTooHeavy(4000, 3000, Array.from({ length: 300 }, (_, i) => node(String(i), 'raster', 0, 0, 300, 200)))).toBe(false);
    // グループは画像を持たないので数えない
    expect(treeToggleTooHeavy(4000, 3000, Array.from({ length: 300 }, (_, i) => node(String(i), 'group', 0, 0, 4000, 3000)))).toBe(false);
    // 予算が極端に小さいときだけ切替不可
    expect(treeToggleTooHeavy(4000, 3000, Array.from({ length: 8 }, (_, i) => node(String(i), 'raster', 0, 0, 4000, 3000)), { maxSide: 4096, maxPixels: 16_777_216, memLimit: 8 })).toBe(true);
    expect(needsColorNote(4, 8)).toBe(true);
    expect(needsColorNote(3, 16)).toBe(true);
    expect(needsColorNote(3, 8)).toBe(false);
  });
});

describe('canvasBlend', () => {
  it('対応モードは Canvas の値に、未対応は source-over', () => {
    expect(canvasBlend('multiply')).toBe('multiply');
    expect(canvasBlend('color burn')).toBe('color-burn');
    expect(canvasBlend('linear burn')).toBe('source-over');
    expect(canvasBlend(undefined)).toBe('source-over');
  });
});

describe('previewPlan / downscaleRgba', () => {
  const node = (id: string, kind: 'group' | 'raster', l: number, t: number, r: number, b: number, children: never[] = []) =>
    ({ id, name: id, kind, hidden: false, opacity: 1, blendMode: 'normal', left: l, top: t, right: r, bottom: b, children });

  it('典型的な大きなイラスト（7000×10000・全面 100 枚）はモバイルでも切替可', () => {
    const nodes = Array.from({ length: 100 }, (_, i) => node(String(i), 'raster', 0, 0, 7000, 10000));
    const mobile = previewPlan(7000, 10000, nodes, defaultPreviewBudget(true));
    const desktop = previewPlan(7000, 10000, nodes, defaultPreviewBudget(false));
    expect(mobile.tooHeavy).toBe(false);
    expect(desktop.tooHeavy).toBe(false);
    expect(Math.max(mobile.width, mobile.height)).toBeLessThanOrEqual(2048);
    expect(mobile.width * mobile.height).toBeLessThanOrEqual(16_777_216);
    expect(mobile.bytes).toBeLessThanOrEqual(384 * 1024 * 1024);
    expect(estimateTreeBytes(7000, 10000, nodes)).toBeGreaterThan(1.5 * 1024 * 1024 * 1024);
  });

  it('6000×8000・全面 100 枚もモバイル予算に収まる', () => {
    const nodes = Array.from({ length: 100 }, (_, i) => node(String(i), 'raster', 0, 0, 6000, 8000));
    const plan = previewPlan(6000, 8000, nodes, defaultPreviewBudget(true));
    expect(plan.tooHeavy).toBe(false);
    expect(plan.width).toBeGreaterThan(100);
    expect(plan.height).toBeGreaterThan(100);
  });

  it('2×2 の単色は 1×1 で同じ色', () => {
    const src = new Uint8ClampedArray([
      255, 0, 0, 255, 255, 0, 0, 255,
      255, 0, 0, 255, 255, 0, 0, 255,
    ]);
    expect([...downscaleRgba(src, 2, 2, 1, 1)]).toEqual([255, 0, 0, 255]);
  });

  it('同じサイズならコピーを返す（元は変えない）', () => {
    const src = new Uint8ClampedArray([10, 20, 30, 40]);
    const out = downscaleRgba(src, 1, 1, 1, 1);
    expect(out).not.toBe(src);
    expect([...out]).toEqual([10, 20, 30, 40]);
    src[0] = 0;
    expect(out[0]).toBe(10);
  });

  it('2×2 の赤と青を平均して 1×1 にする', () => {
    const src = new Uint8ClampedArray([
      255, 0, 0, 255, 0, 0, 255, 255,
      255, 0, 0, 255, 0, 0, 255, 255,
    ]);
    expect([...downscaleRgba(src, 2, 2, 1, 1)]).toEqual([128, 0, 128, 255]);
  });
});

describe('生成した大きい PSD を逐次デコードできる', () => {
  it('小さな生成ファイルを useRawData で 1 枚ずつ読める', () => {
    initializeCanvas(
      (w, h) => ({ width: w, height: h }),
      (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    );
    const bytes = makeLargePsd({ width: 80, height: 60, layers: 4 });
    const psd = readPsd(bytes.buffer, { useRawData: true, useImageData: true, skipThumbnail: true });
    expect(psd.width).toBe(80);
    expect(psd.children?.length).toBe(4);
    const front = getLayerImageData(psd.children![3]!);
    expect(front?.width).toBe(80);
    expect(front?.height).toBe(60);
    expect(front?.data[0]).toBe(40);
    expect(front?.data[1]).toBe(80);
    expect(front?.data[2]).toBe(220);
    const small = downscaleRgba(front!.data as Uint8ClampedArray, 80, 60, 8, 6);
    expect(small.length).toBe(8 * 6 * 4);
    expect(small[0]).toBe(40);
    expect(small[2]).toBe(220);
  });
});
