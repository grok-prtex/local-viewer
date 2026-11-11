/** Illustrator / Photoshop ファイルの判定と、レイヤーツリー変換（表示ロジックは含まない） */

export const PSD_MAX_BYTES = 500 * 1024 * 1024;
export const PSD_MAX_PIXELS = 268_435_456;
export const PSD_LAYER_MEM_LIMIT = 1.5 * 1024 * 1024 * 1024;
/** モバイルではタブが落ちないよう、より小さな予算にします */
export const PSD_LAYER_MEM_LIMIT_MOBILE = 384 * 1024 * 1024;
/** 多くのモバイル Chrome / Safari のキャンバス面積上限（4096²） */
export const PSD_SAFE_CANVAS_PIXELS = 16_777_216;
export const PSD_PREVIEW_MAX_SIDE_MOBILE = 2048;
export const PSD_PREVIEW_MAX_SIDE_DESKTOP = 4096;

export type AiKind = 'pdf' | 'ps' | 'unknown';
export type LayerKind = 'group' | 'text' | 'adjustment' | 'smart' | 'raster';

export interface LayerNode {
  id: string;
  name: string;
  kind: LayerKind;
  hidden: boolean;
  opacity: number;
  blendMode: string;
  left: number;
  top: number;
  right: number;
  bottom: number;
  children: LayerNode[];
}

export interface PsdLayerLike {
  name?: string;
  hidden?: boolean;
  opacity?: number;
  blendMode?: string;
  left?: number;
  top?: number;
  right?: number;
  bottom?: number;
  children?: PsdLayerLike[];
  text?: unknown;
  adjustment?: unknown;
  placedLayer?: unknown;
}

function ascii(b: Uint8Array, start: number, n: number): string {
  const end = Math.min(b.length, start + n);
  let s = '';
  for (let i = start; i < end; i++) s += String.fromCharCode(b[i]);
  return s;
}

/** 先頭 1024 バイトから、PDF 互換の .ai か PostScript のみかを判定します */
export function aiKind(head: Uint8Array): AiKind {
  const s = ascii(head, 0, Math.min(head.length, 1024));
  if (s.includes('%PDF-')) return 'pdf';
  if (s.includes('%!PS-Adobe')) return 'ps';
  return 'unknown';
}

/** 8BPS の直後 2 バイト（big-endian）が 1 なら PSD、2 なら PSB。それ以外は null */
export function psdVersion(head: Uint8Array): 1 | 2 | null {
  if (head.length < 6 || ascii(head, 0, 4) !== '8BPS') return null;
  const v = (head[4] << 8) | head[5];
  return v === 1 || v === 2 ? (v as 1 | 2) : null;
}

/** ファイルヘッダー（26 バイト）から幅・高さ・ビット深度・カラーモードを読みます。PSB も同じ配置です */
export function psdHeader(head: Uint8Array): { width: number; height: number; depth: number; colorMode: number } | null {
  if (head.length < 26 || psdVersion(head) == null) return null;
  const u16 = (o: number) => (head[o] << 8) | head[o + 1];
  const u32 = (o: number) => (((head[o] << 24) | (head[o + 1] << 16) | (head[o + 2] << 8) | head[o + 3]) >>> 0);
  return { height: u32(14), width: u32(18), depth: u16(22), colorMode: u16(24) };
}

export function layerKind(l: PsdLayerLike): LayerKind {
  if (l.children) return 'group';
  if (l.text) return 'text';
  if (l.adjustment) return 'adjustment';
  if (l.placedLayer) return 'smart';
  return 'raster';
}

/** ag-psd の children は下が背面・上が前面。配列の先頭が背面です。表示側で逆順にします */
export function toLayerTree(psd: { children?: PsdLayerLike[] }, prefix = ''): LayerNode[] {
  return (psd.children ?? []).map((l, i) => {
    const id = prefix ? `${prefix}/${i}` : String(i);
    return {
      id,
      name: l.name ?? '',
      kind: layerKind(l),
      hidden: !!l.hidden,
      opacity: l.opacity ?? 1,
      blendMode: l.blendMode ?? (l.children ? 'pass through' : 'normal'),
      left: l.left ?? 0,
      top: l.top ?? 0,
      right: l.right ?? 0,
      bottom: l.bottom ?? 0,
      children: l.children ? toLayerTree({ children: l.children }, id) : [],
    };
  });
}

export function walkLayers(nodes: LayerNode[], fn: (n: LayerNode) => void): void {
  for (const n of nodes) { fn(n); if (n.children.length) walkLayers(n.children, fn); }
}

export function flattenLayers(nodes: LayerNode[]): LayerNode[] {
  const out: LayerNode[] = [];
  walkLayers(nodes, (n) => out.push(n));
  return out;
}

/** 画面上の順（前面が先）。キーボード移動に使う */
export function visualOrder(nodes: LayerNode[]): LayerNode[] {
  const out: LayerNode[] = [];
  const walk = (list: LayerNode[]) => {
    for (const n of [...list].reverse()) {
      out.push(n);
      if (n.children.length) walk(n.children);
    }
  };
  walk(nodes);
  return out;
}


export function countLayers(nodes: LayerNode[]): number {
  return flattenLayers(nodes).length;
}

export function initialVisibility(nodes: LayerNode[]): Record<string, boolean> {
  const v: Record<string, boolean> = {};
  walkLayers(nodes, (n) => { v[n.id] = !n.hidden; });
  return v;
}

export function visibilityChanged(nodes: LayerNode[], vis: Record<string, boolean>): boolean {
  return flattenLayers(nodes).some((n) => (vis[n.id] !== false) !== !n.hidden);
}

/** 先祖のどれかが非表示なら true（子のチェック状態とは別） */
export function ancestorHidden(id: string, vis: Record<string, boolean>): boolean {
  const parts = id.split('/');
  for (let i = 1; i < parts.length; i++) {
    if (vis[parts.slice(0, i).join('/')] === false) return true;
  }
  return false;
}

/**
 * 実際に読み込むレイヤー画像の量（各レイヤーの外接矩形 × 4 バイト）。グループは画像を持たないので数えません。
 * 合成用のキャンバス（全体サイズ）2 枚分も足します。元解像度での見積もりです。
 */
export function estimateTreeBytes(width: number, height: number, nodes: LayerNode[]): number {
  let total = width * height * 4 * 2;
  walkLayers(nodes, (n) => {
    if (n.kind === 'group') return;
    total += Math.max(0, n.right - n.left) * Math.max(0, n.bottom - n.top) * 4;
  });
  return total;
}

export interface PreviewBudget {
  maxSide: number;
  maxPixels: number;
  memLimit: number;
}

export function defaultPreviewBudget(mobile: boolean): PreviewBudget {
  return mobile
    ? { maxSide: PSD_PREVIEW_MAX_SIDE_MOBILE, maxPixels: PSD_SAFE_CANVAS_PIXELS, memLimit: PSD_LAYER_MEM_LIMIT_MOBILE }
    : { maxSide: PSD_PREVIEW_MAX_SIDE_DESKTOP, maxPixels: PSD_SAFE_CANVAS_PIXELS * 4, memLimit: PSD_LAYER_MEM_LIMIT };
}

export function isMobilePreview(input: { minSide: number; coarsePointer: boolean }): boolean {
  return input.coarsePointer || input.minSide <= 900;
}

/** deviceMemoryGb があるときは、端末メモリの約 2 割を上限に（最低 128 MB） */
export function previewBudgetFor(input: { minSide: number; coarsePointer: boolean; deviceMemoryGb?: number }): PreviewBudget {
  const budget = defaultPreviewBudget(isMobilePreview(input));
  const mem = input.deviceMemoryGb;
  if (mem != null && Number.isFinite(mem) && mem > 0) {
    const fromDev = mem * 0.2 * 1024 * 1024 * 1024;
    budget.memLimit = Math.min(budget.memLimit, Math.max(128 * 1024 * 1024, fromDev));
  }
  return budget;
}

/** プレビュー解像度でのレイヤー＋合成キャンバス 2 枚分 */
export function estimateTreeBytesAtPreview(docW: number, docH: number, nodes: LayerNode[], pw: number, ph: number): number {
  const sx = pw / Math.max(docW, 1);
  const sy = ph / Math.max(docH, 1);
  let total = pw * ph * 4 * 2;
  walkLayers(nodes, (n) => {
    if (n.kind === 'group') return;
    const lw = Math.max(0, Math.round(n.right * sx) - Math.round(n.left * sx));
    const lh = Math.max(0, Math.round(n.bottom * sy) - Math.round(n.top * sy));
    total += lw * lh * 4;
  });
  return total;
}

export interface PreviewPlan {
  scaleX: number;
  scaleY: number;
  width: number;
  height: number;
  bytes: number;
  tooHeavy: boolean;
}

/**
 * 最長辺・キャンバス面積・メモリ予算から、合成とレイヤー保持に使うプレビューサイズを決めます。
 * ダウンスケールしても予算に収まらないときだけ tooHeavy です。
 */
export function previewPlan(width: number, height: number, nodes: LayerNode[], budget: PreviewBudget): PreviewPlan {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const raw = estimateTreeBytes(w, h, nodes);
  let scale = 1;
  scale = Math.min(scale, budget.maxSide / Math.max(w, h));
  scale = Math.min(scale, Math.sqrt(budget.maxPixels / (w * h)));
  if (raw > 0) scale = Math.min(scale, Math.sqrt(budget.memLimit / raw));
  if (!(scale > 0) || !Number.isFinite(scale)) scale = 1 / Math.max(w, h);
  scale = Math.min(1, scale);

  let pw = Math.max(1, Math.round(w * scale));
  let ph = Math.max(1, Math.round(h * scale));

  const shrinkTo = (limitPixels: number, limitBytes: number) => {
    const area = () => pw * ph;
    if (area() > limitPixels) {
      const k = Math.sqrt(limitPixels / area()) * 0.999;
      pw = Math.max(1, Math.floor(pw * k) || pw - 1);
      ph = Math.max(1, Math.floor(ph * k) || ph - 1);
    }
    let bytes = estimateTreeBytesAtPreview(w, h, nodes, pw, ph);
    let guard = 0;
    while ((pw * ph > limitPixels || bytes > limitBytes) && (pw > 1 || ph > 1) && guard < 24) {
      const overPx = pw * ph > limitPixels ? (pw * ph) / limitPixels : 1;
      const overMem = bytes > limitBytes ? bytes / limitBytes : 1;
      const k = Math.sqrt(1 / Math.max(overPx, overMem)) * 0.98;
      const npw = Math.max(1, Math.floor(pw * k));
      const nph = Math.max(1, Math.floor(ph * k));
      if (npw === pw && nph === ph) {
        if (pw >= ph && pw > 1) pw -= 1;
        else if (ph > 1) ph -= 1;
        else break;
      } else {
        pw = npw;
        ph = nph;
      }
      bytes = estimateTreeBytesAtPreview(w, h, nodes, pw, ph);
      guard += 1;
    }
    return bytes;
  };

  const bytes = shrinkTo(budget.maxPixels, budget.memLimit);
  return {
    scaleX: pw / w,
    scaleY: ph / h,
    width: pw,
    height: ph,
    bytes,
    tooHeavy: bytes > budget.memLimit || pw * ph > budget.maxPixels,
  };
}

export function treeToggleTooHeavy(width: number, height: number, nodes: LayerNode[], budget?: PreviewBudget): boolean {
  return previewPlan(width, height, nodes, budget ?? defaultPreviewBudget(false)).tooHeavy;
}

function halfRgba(src: Uint8ClampedArray | Uint8Array, sw: number, sh: number): { data: Uint8ClampedArray; width: number; height: number } {
  const dw = Math.max(1, sw >> 1);
  const dh = Math.max(1, sh >> 1);
  const dest = new Uint8ClampedArray(dw * dh * 4);
  for (let y = 0; y < dh; y++) {
    const sy = y * 2;
    const rows = (sy + 1 < sh) ? 2 : 1;
    for (let x = 0; x < dw; x++) {
      const sx = x * 2;
      const cols = (sx + 1 < sw) ? 2 : 1;
      let r = 0, g = 0, b = 0, a = 0;
      for (let yy = 0; yy < rows; yy++) {
        const i = ((sy + yy) * sw + sx) * 4;
        r += src[i]; g += src[i + 1]; b += src[i + 2]; a += src[i + 3];
        if (cols === 2) { r += src[i + 4]; g += src[i + 5]; b += src[i + 6]; a += src[i + 7]; }
      }
      const n = rows * cols;
      const j = (y * dw + x) * 4;
      dest[j] = (r / n + 0.5) | 0;
      dest[j + 1] = (g / n + 0.5) | 0;
      dest[j + 2] = (b / n + 0.5) | 0;
      dest[j + 3] = (a / n + 0.5) | 0;
    }
  }
  return { data: dest, width: dw, height: dh };
}

function boxRgba(src: Uint8ClampedArray | Uint8Array, sw: number, sh: number, dw: number, dh: number): Uint8ClampedArray {
  const dest = new Uint8ClampedArray(dw * dh * 4);
  for (let y = 0; y < dh; y++) {
    const y0 = Math.floor(y * sh / dh);
    const y1 = Math.max(y0 + 1, Math.floor((y + 1) * sh / dh));
    for (let x = 0; x < dw; x++) {
      const x0 = Math.floor(x * sw / dw);
      const x1 = Math.max(x0 + 1, Math.floor((x + 1) * sw / dw));
      let r = 0, g = 0, b = 0, a = 0, n = 0;
      for (let yy = y0; yy < y1; yy++) {
        let i = (yy * sw + x0) * 4;
        for (let xx = x0; xx < x1; xx++) {
          r += src[i]; g += src[i + 1]; b += src[i + 2]; a += src[i + 3];
          i += 4;
          n += 1;
        }
      }
      const j = (y * dw + x) * 4;
      dest[j] = Math.round(r / n);
      dest[j + 1] = Math.round(g / n);
      dest[j + 2] = Math.round(b / n);
      dest[j + 3] = Math.round(a / n);
    }
  }
  return dest;
}

/** 面積平均で RGBA を縮小します。大きく縮小するときは 2×2 を繰り返してから仕上げます。キャンバスは使いません。 */
export function downscaleRgba(src: Uint8ClampedArray | Uint8Array, sw: number, sh: number, dw: number, dh: number): Uint8ClampedArray {
  if (dw < 1 || dh < 1 || sw < 1 || sh < 1) return new Uint8ClampedArray(Math.max(1, dw) * Math.max(1, dh) * 4);
  if (dw === sw && dh === sh) return src instanceof Uint8ClampedArray ? new Uint8ClampedArray(src) : new Uint8ClampedArray(src);
  if (dw > sw || dh > sh) return boxRgba(src, sw, sh, dw, dh);
  let cw = sw, ch = sh, cur: Uint8ClampedArray | Uint8Array = src;
  while (cw >= dw * 2 && ch >= dh * 2) {
    const half = halfRgba(cur, cw, ch);
    cur = half.data;
    cw = half.width;
    ch = half.height;
  }
  if (cw === dw && ch === dh) return cur instanceof Uint8ClampedArray ? cur : new Uint8ClampedArray(cur);
  return boxRgba(cur, cw, ch, dw, dh);
}

/** 1 チャンネル（平面）を面積平均で縮小します */
export function downscaleGray(src: Uint8Array, sw: number, sh: number, dw: number, dh: number): Uint8Array {
  if (dw < 1 || dh < 1 || sw < 1 || sh < 1) return new Uint8Array(Math.max(1, dw) * Math.max(1, dh));
  if (dw === sw && dh === sh) return new Uint8Array(src);
  let cw = sw, ch = sh, cur: Uint8Array = dw <= sw && dh <= sh ? src : src;
  if (dw <= sw && dh <= sh) {
    while (cw >= dw * 2 && ch >= dh * 2) {
      const nw = Math.max(1, cw >> 1), nh = Math.max(1, ch >> 1);
      const next = new Uint8Array(nw * nh);
      for (let y = 0; y < nh; y++) {
        const sy = y * 2;
        const rows = (sy + 1 < ch) ? 2 : 1;
        for (let x = 0; x < nw; x++) {
          const sx = x * 2;
          const cols = (sx + 1 < cw) ? 2 : 1;
          let s = 0;
          for (let yy = 0; yy < rows; yy++) {
            const i = (sy + yy) * cw + sx;
            s += cur[i];
            if (cols === 2) s += cur[i + 1];
          }
          next[y * nw + x] = (s / (rows * cols) + 0.5) | 0;
        }
      }
      cur = next; cw = nw; ch = nh;
    }
    if (cw === dw && ch === dh) return cur === src ? new Uint8Array(cur) : cur;
  }
  const dest = new Uint8Array(dw * dh);
  for (let y = 0; y < dh; y++) {
    const y0 = Math.floor(y * ch / dh);
    const y1 = Math.max(y0 + 1, Math.floor((y + 1) * ch / dh));
    for (let x = 0; x < dw; x++) {
      const x0 = Math.floor(x * cw / dw);
      const x1 = Math.max(x0 + 1, Math.floor((x + 1) * cw / dw));
      let s = 0, n = 0;
      for (let yy = y0; yy < y1; yy++) {
        let i = yy * cw + x0;
        for (let xx = x0; xx < x1; xx++, i++) { s += cur[i]; n += 1; }
      }
      dest[y * dw + x] = Math.round(s / n);
    }
  }
  return dest;
}

export function fitToSafeCanvas(width: number, height: number, maxPixels = PSD_SAFE_CANVAS_PIXELS, maxSide?: number): { width: number; height: number } {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  let scale = 1;
  if (maxSide != null) scale = Math.min(scale, maxSide / Math.max(w, h));
  if (w * h * scale * scale > maxPixels) scale = Math.min(scale, Math.sqrt(maxPixels / (w * h)));
  const pw = Math.max(1, Math.round(w * scale));
  const ph = Math.max(1, Math.round(h * scale));
  if (pw * ph <= maxPixels && (maxSide == null || Math.max(pw, ph) <= maxSide)) return { width: pw, height: ph };
  const k = Math.sqrt(maxPixels / (pw * ph)) * 0.999;
  return { width: Math.max(1, Math.floor(pw * k)), height: Math.max(1, Math.floor(ph * k)) };
}

/** 16bit は上位 8bit、32bit（0–1）は 0–255 に変換します。ガンマは変えません */
export function to8bit(data: Uint8ClampedArray | Uint8Array | Uint16Array | Float32Array): Uint8ClampedArray {
  if (data instanceof Uint8ClampedArray) return data;
  if (data instanceof Uint8Array) return new Uint8ClampedArray(data);
  const out = new Uint8ClampedArray(data.length);
  if (data instanceof Uint16Array) {
    for (let i = 0; i < data.length; i++) out[i] = data[i] >> 8;
  } else {
    for (let i = 0; i < data.length; i++) {
      const v = data[i];
      out[i] = v <= 0 ? 0 : v >= 1 ? 255 : Math.round(v * 255);
    }
  }
  return out;
}

export function hasCompositeImage(psd: {
  imageData?: { data: ArrayLike<number> };
  imageResources?: { versionInfo?: { hasRealMergedData?: boolean } };
  children?: unknown[];
}): boolean {
  const merged = psd.imageResources?.versionInfo?.hasRealMergedData;
  if (merged === false) return false;
  const data = psd.imageData?.data;
  if (!data || data.length < 4) return false;
  if (merged === true) return true;
  if (psd.children && psd.children.length) {
    for (let i = 3; i < data.length; i += 4) if (data[i] !== 0) return true;
    return false;
  }
  return true;
}

/** CMYK または 16bit 以上なら、表示用に変換した旨の注記が必要です */
export function needsColorNote(colorMode?: number, bitsPerChannel?: number): boolean {
  return colorMode === 4 || (bitsPerChannel != null && bitsPerChannel > 8);
}

const BLEND: Record<string, GlobalCompositeOperation> = {
  normal: 'source-over',
  multiply: 'multiply',
  screen: 'screen',
  overlay: 'overlay',
  darken: 'darken',
  lighten: 'lighten',
  'color dodge': 'color-dodge',
  'color burn': 'color-burn',
  'hard light': 'hard-light',
  'soft light': 'soft-light',
  difference: 'difference',
  exclusion: 'exclusion',
  hue: 'hue',
  saturation: 'saturation',
  color: 'color',
  luminosity: 'luminosity',
};

/** 対応していない合成モード（linear burn など）は normal 扱いにします */
export function canvasBlend(mode?: string): GlobalCompositeOperation {
  return (mode && BLEND[mode]) || 'source-over';
}
