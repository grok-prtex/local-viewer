import { describe, it, expect } from 'vitest';
import { initializeCanvas, readPsd } from 'ag-psd';
import { decodeLayerPreview } from './psdLayerPreview';
import { makeLargePsd } from '../tests/helpers/makeLargePsd';

describe('decodeLayerPreview', () => {
  it('zip 圧縮の全面レイヤーをプレビューサイズへ直接落とす', async () => {
    initializeCanvas(
      (w, h) => ({ width: w, height: h }),
      (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    );
    const bytes = makeLargePsd({ width: 80, height: 60, layers: 4 });
    const psd = readPsd(bytes.buffer, { useRawData: true, useImageData: true, skipThumbnail: true });
    const raw = psd.children![3]!.rawData;
    expect(raw).toBeTruthy();
    const dest = await decodeLayerPreview(raw!, 80, 60, 8, 6);
    expect(dest).toBeTruthy();
    expect(dest!.length).toBe(8 * 6 * 4);
    expect(dest![0]).toBe(40);
    expect(dest![1]).toBe(80);
    expect(dest![2]).toBe(220);
    expect(dest![3]).toBe(255);
    const back = await decodeLayerPreview(psd.children![0]!.rawData!, 80, 60, 8, 6);
    expect(back![0]).toBe(220);
    expect(back![1]).toBe(40);
    expect(back![2]).toBe(40);
  });
});
