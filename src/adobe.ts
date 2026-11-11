/** Illustrator / Photoshop ファイルの判定と、レイヤーツリー変換（表示ロジックは含まない） */

export const PSD_MAX_BYTES = 500 * 1024 * 1024;
export const PSD_MAX_PIXELS = 268_435_456;
export const PSD_LAYER_MEM_LIMIT = 1.5 * 1024 * 1024 * 1024;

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
 * 合成用のキャンバス（全体サイズ）2 枚分も足します。
 */
export function estimateTreeBytes(width: number, height: number, nodes: LayerNode[]): number {
  let total = width * height * 4 * 2;
  walkLayers(nodes, (n) => {
    if (n.kind === 'group') return;
    total += Math.max(0, n.right - n.left) * Math.max(0, n.bottom - n.top) * 4;
  });
  return total;
}

export function treeToggleTooHeavy(width: number, height: number, nodes: LayerNode[]): boolean {
  return estimateTreeBytes(width, height, nodes) > PSD_LAYER_MEM_LIMIT;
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
