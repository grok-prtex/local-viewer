/**
 * レイヤーの圧縮チャンネルを、フル解像度の RGBA を作らずプレビューサイズへ直接落とします。
 * 大きなイラストをモバイルで開いても、1 枚あたり数千万ピクセルのバッファを持たないようにします。
 */
import { downscaleGray } from './adobe';

export interface RawChannel {
  id: number;
  compression: number;
  data?: Uint8Array;
}

export interface LayerRawLike {
  colorMode: number;
  bitsPerChannel: number;
  channels: RawChannel[];
  large: boolean;
}

function u16(d: Uint8Array, o: number): number {
  return (d[o] << 8) | d[o + 1];
}
function u32(d: Uint8Array, o: number): number {
  return ((d[o] << 24) | (d[o + 1] << 16) | (d[o + 2] << 8) | d[o + 3]) >>> 0;
}

/** PackBits（Photoshop RLE）で 1 チャンネル分を展開します */
export function decodeRleChannel(data: Uint8Array, width: number, height: number, large: boolean): Uint8Array {
  const out = new Uint8Array(width * height);
  const lenSize = large ? 4 : 2;
  let p = height * lenSize;
  for (let y = 0; y < height; y++) {
    const rowLen = large ? u32(data, y * 4) : u16(data, y * 2);
    const rowEnd = Math.min(data.length, p + rowLen);
    let x = 0;
    const dest = y * width;
    while (x < width && p < rowEnd) {
      const sig = (data[p++] << 24) >> 24;
      if (sig >= 0) {
        const count = sig + 1;
        for (let i = 0; i < count && x < width && p < rowEnd; i++, x++) out[dest + x] = data[p++];
      } else if (sig !== -128) {
        if (p >= rowEnd) break;
        const count = 1 - sig;
        const v = data[p++];
        for (let i = 0; i < count && x < width; i++, x++) out[dest + x] = v;
      }
    }
    p = rowEnd;
  }
  return out;
}

export async function inflateZlib(data: Uint8Array): Promise<Uint8Array> {
  const ds = new DecompressionStream('deflate');
  const out = await new Response(new Blob([data]).stream().pipeThrough(ds)).arrayBuffer();
  return new Uint8Array(out);
}

async function decodeChannel(ch: RawChannel, width: number, height: number, large: boolean): Promise<Uint8Array | undefined> {
  const data = ch.data;
  if (!data || !width || !height) return undefined;
  if (ch.compression === 0) {
    if (data.length < width * height) return undefined;
    return data.subarray(0, width * height);
  }
  if (ch.compression === 1) return decodeRleChannel(data, width, height, large);
  if (ch.compression === 2) {
    const plane = await inflateZlib(data);
    if (plane.length < width * height) return undefined;
    return plane.length === width * height ? plane : plane.subarray(0, width * height);
  }
  return undefined;
}

function downscalePlane(src: Uint8Array, sw: number, sh: number, dw: number, dh: number): Uint8Array {
  return downscaleGray(src, sw, sh, dw, dh);
}

/**
 * 8bit RGB / グレイのレイヤーを destW×destH の RGBA にします。
 * 非対応（16bit・CMYK・zip 予測など）は undefined を返し、呼び出し側でフルデコードに落とします。
 */
export async function decodeLayerPreview(
  raw: LayerRawLike,
  srcW: number,
  srcH: number,
  destW: number,
  destH: number,
): Promise<Uint8ClampedArray | undefined> {
  if (raw.bitsPerChannel !== 8) return undefined;
  if (raw.colorMode !== 3 && raw.colorMode !== 1) return undefined;
  if (srcW < 1 || srcH < 1 || destW < 1 || destH < 1) return undefined;
  const byId = new Map<number, RawChannel>();
  for (const ch of raw.channels) byId.set(ch.id, ch);
  const ids = raw.colorMode === 1 ? [0] : [0, 1, 2];
  const dest = new Uint8ClampedArray(destW * destH * 4);
  for (let c = 0; c < ids.length; c++) {
    const ch = byId.get(ids[c]);
    if (!ch) return undefined;
    const plane = await decodeChannel(ch, srcW, srcH, raw.large);
    if (!plane) return undefined;
    const small = (srcW === destW && srcH === destH) ? plane : downscalePlane(plane, srcW, srcH, destW, destH);
    for (let i = 0, p = c; i < small.length; i++, p += 4) dest[p] = small[i];
  }
  const alphaCh = byId.get(-1);
  if (alphaCh?.data) {
    const plane = await decodeChannel(alphaCh, srcW, srcH, raw.large);
    if (plane) {
      const small = (srcW === destW && srcH === destH) ? plane : downscalePlane(plane, srcW, srcH, destW, destH);
      for (let i = 0, p = 3; i < small.length; i++, p += 4) dest[p] = small[i];
    } else {
      for (let p = 3; p < dest.length; p += 4) dest[p] = 255;
    }
  } else {
    for (let p = 3; p < dest.length; p += 4) dest[p] = 255;
  }
  if (raw.colorMode === 1) {
    for (let p = 0; p < dest.length; p += 4) {
      dest[p + 1] = dest[p];
      dest[p + 2] = dest[p];
    }
  }
  return dest;
}
