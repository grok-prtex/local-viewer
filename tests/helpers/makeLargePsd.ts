/** テスト用に、全面ベタ塗りレイヤーの大きな PSD をメモリ節約して生成します（ファイルはコミットしません）。 */
import { deflateSync } from 'node:zlib';
import { initializeCanvas, writePsd, type Layer, type Psd } from 'ag-psd';

let canvasReady = false;
function ensureCanvas() {
  if (canvasReady) return;
  initializeCanvas(
    (width, height) => ({ width, height }),
    (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }),
  );
  canvasReady = true;
}

export interface MakeLargePsdOptions {
  width?: number;
  height?: number;
  /** 全面ラスターレイヤーの枚数（グループは含みません） */
  layers?: number;
}

const zipCache = new Map<string, Uint8Array>();

function zipSolid(width: number, height: number, value: number): Uint8Array {
  const key = `${width}x${height}:${value}`;
  const hit = zipCache.get(key);
  if (hit) return hit;
  const data = new Uint8Array(deflateSync(Buffer.alloc(width * height, value)));
  zipCache.set(key, data);
  return data;
}

function rawLayer(width: number, height: number, r: number, g: number, b: number, a = 255) {
  return {
    colorMode: 3 as const,
    bitsPerChannel: 8,
    large: false,
    channels: [
      { id: 0, compression: 2 as const, data: zipSolid(width, height, r) },
      { id: 1, compression: 2 as const, data: zipSolid(width, height, g) },
      { id: 2, compression: 2 as const, data: zipSolid(width, height, b) },
      { id: -1, compression: 2 as const, data: zipSolid(width, height, a) },
    ],
  };
}

function colorFor(i: number, layers: number): [number, number, number] {
  if (i === 0) return [220, 40, 40];
  if (i === layers - 1) return [40, 80, 220];
  return [40, 180, 90];
}

/** 既定は 6000×8000・全面 100 枚。背面は赤、前面は青、中間は緑の不透明レイヤーです。 */
export function makeLargePsd(opts: MakeLargePsdOptions = {}): Uint8Array {
  ensureCanvas();
  const width = opts.width ?? 6000;
  const height = opts.height ?? 8000;
  const layers = opts.layers ?? 100;
  const children: Layer[] = [];
  for (let i = 0; i < layers; i++) {
    const [r, g, b] = colorFor(i, layers);
    children.push({
      name: `L${i}`,
      left: 0,
      top: 0,
      right: width,
      bottom: height,
      rawData: rawLayer(width, height, r, g, b),
    });
  }
  const [tr, tg, tb] = colorFor(layers - 1, layers);
  const imageData = { width, height, data: new Uint8ClampedArray(width * height * 4) };
  for (let i = 0; i < width * height; i++) {
    const p = i * 4;
    imageData.data[p] = tr;
    imageData.data[p + 1] = tg;
    imageData.data[p + 2] = tb;
    imageData.data[p + 3] = 255;
  }
  const psd: Psd = {
    width,
    height,
    children,
    imageData,
    imageResources: {
      versionInfo: { hasRealMergedData: true, writerName: 'local-viewer-test', readerName: 'local-viewer-test', fileVersion: 1 },
    },
  };
  return new Uint8Array(writePsd(psd));
}

export function clearLargePsdCache() {
  zipCache.clear();
}
