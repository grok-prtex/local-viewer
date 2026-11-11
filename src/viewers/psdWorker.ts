/// <reference lib="webworker" />
/**
 * ag-psd で PSD / PSB を読み、統合画像とレイヤー合成を返します。
 * ファイルはワーカー内だけに置き、メインスレッドへは画像ピクセルだけを転送します。通信はしません。
 */
import { initializeCanvas, readPsd, type Layer, type Psd, type PixelData } from 'ag-psd';

// ワーカーには document が無いので、OffscreenCanvas で canvas / ImageData を用意します
initializeCanvas(
  (width, height) => new OffscreenCanvas(width, height) as unknown as HTMLCanvasElement,
  (width, height) => new ImageData(width, height),
);

import {
  toLayerTree, hasCompositeImage, to8bit, canvasBlend, needsColorNote,
  layerToggleTooHeavy, countLayers, type LayerNode,
} from '../adobe';

type Vis = Record<string, boolean>;
type Pixel = { width: number; height: number; data: Uint8ClampedArray };

let buf: ArrayBuffer | null = null;
let metaTree: LayerNode[] = [];
let layers: Psd | null = null;
let width = 0;
let height = 0;

const post = (m: unknown, tr: Transferable[] = []) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(m, tr);

function pixels(d: PixelData): Pixel {
  const data = to8bit(d.data as Uint8ClampedArray | Uint8Array | Uint16Array | Float32Array);
  return { width: d.width, height: d.height, data: data.length === d.width * d.height * 4 ? data : new Uint8ClampedArray(data) };
}

function transfer(image: Pixel) {
  return { image, transfer: [image.data.buffer] as Transferable[] };
}

type Ctx = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;

function makeCtx(w: number, h: number): { canvas: OffscreenCanvas; ctx: Ctx } | null {
  if (typeof OffscreenCanvas === 'undefined') return null;
  const canvas = new OffscreenCanvas(Math.max(1, w), Math.max(1, h));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  return { canvas, ctx };
}

function drawLayer(ctx: Ctx, layer: Layer, id: string, vis: Vis, parentOn: boolean) {
  const on = parentOn && vis[id] !== false;
  if (!on) return;
  const kids = layer.children;
  if (kids?.length) {
    const mode = layer.blendMode ?? 'pass through';
    if (mode === 'pass through') {
      kids.forEach((c, i) => drawLayer(ctx, c, `${id}/${i}`, vis, true));
      return;
    }
    const tmp = makeCtx(width, height);
    if (!tmp) return;
    kids.forEach((c, i) => drawLayer(tmp.ctx, c, `${id}/${i}`, vis, true));
    ctx.save();
    ctx.globalAlpha = layer.opacity ?? 1;
    ctx.globalCompositeOperation = canvasBlend(mode);
    ctx.drawImage(tmp.canvas, 0, 0);
    ctx.restore();
    return;
  }
  if (!layer.imageData) return;
  const im = pixels(layer.imageData);
  const tmp = makeCtx(im.width, im.height);
  if (!tmp) return;
  tmp.ctx.putImageData(new ImageData(im.data, im.width, im.height), 0, 0);
  ctx.save();
  ctx.globalAlpha = layer.opacity ?? 1;
  ctx.globalCompositeOperation = canvasBlend(layer.blendMode);
  ctx.drawImage(tmp.canvas, layer.left ?? 0, layer.top ?? 0);
  ctx.restore();
}

function composite(vis: Vis): Pixel {
  const made = makeCtx(width, height);
  if (!made || !layers) throw new Error('composite');
  (layers.children ?? []).forEach((c, i) => drawLayer(made.ctx, c, String(i), vis, true));
  const img = made.ctx.getImageData(0, 0, width, height);
  return { width, height, data: img.data };
}

self.onmessage = (e: MessageEvent<{ type: string; buf?: ArrayBuffer; vis?: Vis }>) => {
  const msg = e.data;
  try {
    if (msg.type === 'open' && msg.buf) {
      buf = msg.buf;
      layers = null;
      const psd = readPsd(buf, { skipLayerImageData: true, skipThumbnail: true, useImageData: true, skipLinkedFilesData: true });
      width = psd.width;
      height = psd.height;
      if (!hasCompositeImage(psd) || !psd.imageData) {
        post({ type: 'opened', ok: false, error: 'no-composite' });
        return;
      }
      metaTree = toLayerTree(psd);
      const image = pixels(psd.imageData);
      const { transfer: tr } = transfer(image);
      post({
        type: 'opened',
        ok: true,
        width,
        height,
        bits: psd.bitsPerChannel,
        colorMode: psd.colorMode,
        tree: metaTree,
        colorConverted: needsColorNote(psd.colorMode, psd.bitsPerChannel),
        toggleDisabled: layerToggleTooHeavy(width, height, countLayers(metaTree)),
        image,
      }, tr);
      return;
    }
    if (msg.type === 'load-layers') {
      if (!buf) throw new Error('no-buf');
      layers = readPsd(buf, { skipCompositeImageData: true, skipThumbnail: true, useImageData: true, skipLinkedFilesData: true });
      post({ type: 'layers-ready' });
      return;
    }
    if (msg.type === 'composite' && msg.vis) {
      if (!layers) throw new Error('no-layers');
      const image = composite(msg.vis);
      const { transfer: tr } = transfer(image);
      post({ type: 'composited', image }, tr);
      return;
    }
  } catch (err) {
    post({ type: 'error', error: String(err) });
  }
};
