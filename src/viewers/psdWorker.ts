/// <reference lib="webworker" />
/**
 * ag-psd で PSD / PSB を読み、統合画像とレイヤー合成を返します。
 * ファイルはワーカー内だけに置き、メインスレッドへは画像ピクセルだけを転送します。通信はしません。
 * 大きなイラストはプレビュー解像度へ逐次ダウンスケールして保持し、モバイルのキャンバス上限を超えないようにします。
 */
import { initializeCanvas, readPsd, getLayerImageData, type Layer, type Psd, type PixelData } from 'ag-psd';

// ワーカーには document が無いので、OffscreenCanvas で canvas / ImageData を用意します
initializeCanvas(
  (width, height) => new OffscreenCanvas(width, height) as unknown as HTMLCanvasElement,
  (width, height) => new ImageData(width, height),
);

import {
  toLayerTree, hasCompositeImage, to8bit, canvasBlend, needsColorNote,
  previewPlan, defaultPreviewBudget, downscaleRgba,
  type LayerNode, type PreviewBudget, type PreviewPlan,
} from '../adobe';
import { decodeLayerPreview } from '../psdLayerPreview';

type Vis = Record<string, boolean>;
type Pixel = { width: number; height: number; data: Uint8ClampedArray };

let buf: ArrayBuffer | null = null;
let metaTree: LayerNode[] = [];
let layers: Psd | null = null;
let docW = 0;
let docH = 0;
let plan: PreviewPlan = { scaleX: 1, scaleY: 1, width: 1, height: 1, bytes: 0, tooHeavy: false };
let budget: PreviewBudget = defaultPreviewBudget(false);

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
  try {
    const canvas = new OffscreenCanvas(Math.max(1, w), Math.max(1, h));
    if (canvas.width !== Math.max(1, w) || canvas.height !== Math.max(1, h)) return null;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    return { canvas, ctx };
  } catch {
    return null;
  }
}

function previewPixels(src: Pixel, pw: number, ph: number): Pixel {
  if (src.width === pw && src.height === ph) return src;
  return { width: pw, height: ph, data: downscaleRgba(src.data, src.width, src.height, pw, ph) };
}

function scaledRect(left: number, top: number, right: number, bottom: number) {
  const dl = Math.round(left * plan.scaleX);
  const dt = Math.round(top * plan.scaleY);
  const dr = Math.round(right * plan.scaleX);
  const db = Math.round(bottom * plan.scaleY);
  return { left: dl, top: dt, width: Math.max(0, dr - dl), height: Math.max(0, db - dt) };
}

async function prepareLayer(layer: Layer) {
  const kids = layer.children;
  if (kids?.length) {
    for (const c of kids) await prepareLayer(c);
    return;
  }
  const box = scaledRect(layer.left ?? 0, layer.top ?? 0, layer.right ?? 0, layer.bottom ?? 0);
  const raw = layer.rawData;
  let data: Uint8ClampedArray | undefined;
  if (raw && box.width && box.height) {
    try {
      data = await decodeLayerPreview(raw, Math.max(0, (layer.right ?? 0) - (layer.left ?? 0)), Math.max(0, (layer.bottom ?? 0) - (layer.top ?? 0)), box.width, box.height);
    } catch {
      data = undefined;
    }
  }
  if (!data && box.width && box.height) {
    let full: PixelData | undefined;
    try { full = getLayerImageData(layer); } catch { full = undefined; }
    if (full && full.width && full.height) {
      const src = to8bit(full.data as Uint8ClampedArray | Uint8Array | Uint16Array | Float32Array);
      data = (box.width === full.width && box.height === full.height && src.length === box.width * box.height * 4)
        ? (src instanceof Uint8ClampedArray ? src : new Uint8ClampedArray(src))
        : downscaleRgba(src, full.width, full.height, box.width, box.height);
    }
  }
  delete layer.rawData;
  delete layer.canvas;
  if (layer.mask) {
    delete layer.mask.imageData;
    delete layer.mask.canvas;
  }
  if (layer.realMask) {
    delete layer.realMask.imageData;
    delete layer.realMask.canvas;
  }
  layer.imageData = data ? { width: box.width, height: box.height, data } : undefined;
}

async function prepareAll(nodes: Layer[] | undefined) {
  for (const layer of nodes ?? []) {
    await prepareLayer(layer);
    await new Promise<void>((r) => setTimeout(r, 0));
  }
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
    const tmp = makeCtx(plan.width, plan.height);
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
  const box = scaledRect(layer.left ?? 0, layer.top ?? 0, layer.right ?? 0, layer.bottom ?? 0);
  ctx.save();
  ctx.globalAlpha = layer.opacity ?? 1;
  ctx.globalCompositeOperation = canvasBlend(layer.blendMode);
  ctx.drawImage(tmp.canvas, box.left, box.top);
  ctx.restore();
}

function composite(vis: Vis): Pixel {
  const made = makeCtx(plan.width, plan.height);
  if (!made || !layers) throw new Error('composite');
  (layers.children ?? []).forEach((c, i) => drawLayer(made.ctx, c, String(i), vis, true));
  const img = made.ctx.getImageData(0, 0, plan.width, plan.height);
  return { width: plan.width, height: plan.height, data: img.data };
}

self.onmessage = async (e: MessageEvent<{ type: string; buf?: ArrayBuffer; vis?: Vis; budget?: PreviewBudget }>) => {
  const msg = e.data;
  try {
    if (msg.type === 'open' && msg.buf) {
      buf = msg.buf;
      layers = null;
      if (msg.budget) budget = msg.budget;
      const psd = readPsd(buf, { skipLayerImageData: true, skipThumbnail: true, useImageData: true, skipLinkedFilesData: true });
      docW = psd.width;
      docH = psd.height;
      if (!hasCompositeImage(psd) || !psd.imageData) {
        post({ type: 'opened', ok: false, error: 'no-composite' });
        return;
      }
      metaTree = toLayerTree(psd);
      plan = previewPlan(docW, docH, metaTree, budget);
      const full = pixels(psd.imageData);
      // 統合画像のフル解像度バッファはここで捨て、プレビューだけを送ります（モバイルのキャンバス上限対策）
      const image = previewPixels(full, plan.width, plan.height);
      const { transfer: tr } = transfer(image);
      post({
        type: 'opened',
        ok: true,
        width: docW,
        height: docH,
        previewWidth: plan.width,
        previewHeight: plan.height,
        bits: psd.bitsPerChannel,
        colorMode: psd.colorMode,
        tree: metaTree,
        colorConverted: needsColorNote(psd.colorMode, psd.bitsPerChannel),
        toggleDisabled: plan.tooHeavy,
        image,
      }, tr);
      return;
    }
    if (msg.type === 'load-layers') {
      if (!buf) throw new Error('no-buf');
      if (msg.budget) {
        budget = msg.budget;
        plan = previewPlan(docW, docH, metaTree, budget);
      }
      const psd = readPsd(buf, { skipCompositeImageData: true, skipThumbnail: true, useRawData: true, useImageData: true, skipLinkedFilesData: true });
      await prepareAll(psd.children);
      layers = psd;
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
